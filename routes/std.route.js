import { Router } from "express";
import pool from "../config/pg.js";
import upload from "../middleware/upload.js";
import fs from "fs";
import path from "path";

const stdRoute = Router();

// ==========================================
// 1. ลงทะเบียน (Register) - แก้ไขจุดที่ Error แล้ว
// ==========================================
stdRoute.post("/create-std", async (req, res) => {
  const client = await pool.connect(); // ใช้ client เพื่อทำ Transaction
  try {
    const { fullName, studentId, username, password } = req.body;

    // 1. เช็คค่าว่าง
    if (!fullName || !studentId || !username || !password) {
      return res.status(400).json({ err: "กรุณากรอกข้อมูลให้ครบทุกช่อง" });
    }

    await client.query("BEGIN"); // เริ่ม Transaction

    // 2. เช็คว่ามีรหัสนักศึกษาซ้ำไหม
    const isStdExist = `SELECT * FROM students WHERE std_class_id = $1`;
    const findStdIdExist = await client.query(isStdExist, [studentId]);
    if (findStdIdExist.rows.length > 0) {
      await client.query("ROLLBACK");
      return res.status(400).json({
        err: "มีข้อมูลรหัสนักศึกษานี้อยู่แล้ว ไม่สามารถลงทะเบียนได้",
      });
    }

    // 3. เช็คว่ามี Username ซ้ำไหม
    const userExistQuery = `SELECT * FROM users WHERE username = $1`;
    const findUserExist = await client.query(userExistQuery, [username]);
    if (findUserExist.rows.length > 0) {
      await client.query("ROLLBACK");
      return res.status(400).json({
        err: "มีข้อมูล username นี้อยู่แล้ว ไม่สามารถลงทะเบียนได้",
      });
    }

    // 4. บันทึกลงตาราง users (ต้องใส่ student_id ด้วย ตามที่คุณแก้ DB มา)
    // role_id = 1 (สมมติว่าเป็นนักเรียน)
    const insertUserSql = `
        INSERT INTO users (student_id, username, password, role_id) 
        VALUES ($1, $2, $3, $4) 
        RETURNING *`;
    await client.query(insertUserSql, [studentId, username, password, 1]);

    // 5. บันทึกลงตาราง students
    const insertStudentSql = `
        INSERT INTO students (fullname, std_class_id, username, password, major) 
        VALUES ($1, $2, $3, $4, $5) 
        RETURNING *`;
    const result = await client.query(insertStudentSql, [
      fullName,
      studentId,
      username,
      password,
      "IT",
    ]);

    await client.query("COMMIT"); // ยืนยันการบันทึกข้อมูล

    return res.status(200).json({ ok: true, msg: "ลงทะเบียนสำเร็จ" });

  } catch (error) {
    await client.query("ROLLBACK"); // ถ้าพัง ให้ยกเลิกการบันทึกทั้งหมด
    console.error("Register Error:", error);
    res.status(500).json({ err: "Internal server error", detail: error.message });
  } finally {
    client.release();
  }
});

// ==========================================
// 2. เข้าสู่ระบบ (Login)
// ==========================================
stdRoute.post("/login", async (req, res) => {
  try {
    const { username, password } = req.body;

    if (!username || !password) {
      return res.status(400).json({ err: "กรุณากรอก username และ password" });
    }

    let role = 1;
    // เช็คในตาราง students ก่อน
    let query = "SELECT * FROM students WHERE username = $1 AND password = $2";
    let result = await pool.query(query, [username, password]);

    // ถ้าไม่เจอใน students ไปเช็คใน professors
    if (result.rows.length < 1) {
      query = "SELECT * FROM professors WHERE username = $1 AND password = $2";
      role = 2; // สมมติว่า 2 คืออาจารย์
      result = await pool.query(query, [username, password]);
    }

    if (result.rows.length === 0) {
      return res.status(401).json({ err: "ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง" });
    }

    // เจอข้อมูล ส่งกลับไปหน้าบ้าน
    return res.status(200).json({
      ok: true,
      data: { ...result.rows[0], role },
    });

  } catch (error) {
    console.error("Login Error:", error);
    return res.status(500).json({ err: "Internal server error" });
  }
});

// ==========================================
// 3. แก้ไขข้อมูลนักเรียน (Update Profile)
// ==========================================
stdRoute.put("/students/:id", upload.single("profile"), async (req, res) => {
  try {
    const { id } = req.params;
    const { fullname, major } = req.body;
    const filePath = req.file ? req.file.path : null;

    if (!id) return res.status(400).json({ err: "กรุณาระบุ id" });

    // 1. ดึงข้อมูลเก่าเพื่อเอารูปเดิมมาลบ (ถ้ามี)
    const qSelect = "SELECT profile FROM students WHERE student_id = $1";
    const student = await pool.query(qSelect, [id]);

    if (student.rows.length === 0) {
      return res.status(404).json({ err: "ไม่พบนักเรียน" });
    }

    // 2. ลบรูปเก่าทิ้ง ถ้ามีการอัปโหลดรูปใหม่เข้ามา
    if (filePath) {
      const oldProfile = student.rows[0].profile;
      if (oldProfile && oldProfile !== 'default.png') { // เช็คเพิ่มว่าไม่ใช่รูป default
        const oldPath = path.resolve(oldProfile);
        if (fs.existsSync(oldPath)) {
          await fs.promises.unlink(oldPath).catch(e => console.log("ลบรูปเก่าไม่ได้:", e));
        }
      }
    }

    // 3. Update ข้อมูล (ใช้ COALESCE เพื่อคงค่าเดิมถ้าไม่มีการส่งค่าใหม่มา)
    const query = `
      UPDATE students
      SET
        fullname = COALESCE($1, fullname),
        major = COALESCE($2, major),
        profile = COALESCE($3, profile)
      WHERE student_id = $4
      RETURNING *
    `;

    const result = await pool.query(query, [
      fullname || null, // ส่ง null ถ้าไม่มีค่า เพื่อให้ COALESCE ทำงาน
      major || null,
      filePath || null,
      id, // ระวังตรงนี้! ถ้า student_id ใน DB เป็น string ไม่ต้องใส่ Number() แต่ถ้าเป็น Int ให้ใส่
    ]);

    return res.status(200).json({
      ok: true,
      data: result.rows[0],
    });

  } catch (error) {
    console.error("Update Error:", error);
    return res.status(500).json({ err: "Internal server error", detail: error.message });
  }
});

// ==========================================
// 4. ดึงข้อมูลนักเรียน 1 คน (Get One)
// ==========================================
stdRoute.get("/students/:id", async (req, res) => {
  try {
    const { id } = req.params;
    if (!id) return res.status(400).json({ err: "กรุณาระบุ id" });

    const query = `
      SELECT student_id, fullname, std_class_id, username, major, profile
      FROM students
      WHERE student_id = $1
    `;
    const result = await pool.query(query, [id]);

    if (result.rows.length === 0) {
      return res.status(404).json({ err: "ไม่พบข้อมูลนักเรียน" });
    }

    return res.status(200).json({ data: result.rows[0] });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ err: "Internal server error" });
  }
});

// ==========================================
// 5. ดึงข้อมูลนักเรียนทั้งหมด (Get All)
// ==========================================
stdRoute.get("/students", async (req, res) => {
  try {
    const query = `
      SELECT student_id, fullname, std_class_id, username, major, profile
      FROM students 
      ORDER BY student_id ASC
    `;
    const result = await pool.query(query);
    
    return res.status(200).json({
      total: result.rows.length,
      data: result.rows,
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ err: "Internal server error" });
  }
});

// ==========================================
// 6. ลบข้อมูลนักเรียน (Delete)
// ==========================================
stdRoute.delete("/students/:id", async (req, res) => {
  const client = await pool.connect();
  try {
    const { id } = req.params;
    await client.query("BEGIN");

    // ลบ Attendance ก่อน (ถ้ามี)
    await client.query("DELETE FROM attendance WHERE student_id = $1", [id]);
    
    // ลบ Enrollments (ถ้ามี)
    await client.query("DELETE FROM enrollments WHERE student_id = $1", [id]);
    
    // ลบ User (Login info) - ถ้าต้องการลบด้วย
    await client.query("DELETE FROM users WHERE student_id = $1", [id]);

    // สุดท้ายลบ Students
    const result = await client.query(
      "DELETE FROM students WHERE student_id = $1 RETURNING student_id",
      [id]
    );

    if (result.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ err: "ไม่พบข้อมูลนักเรียน" });
    }

    await client.query("COMMIT");
    return res.status(200).json({ ok: true, msg: "ลบข้อมูลเรียบร้อย" });

  } catch (error) {
    await client.query("ROLLBACK");
    console.error(error);
    return res.status(500).json({ err: "Internal server error" });
  } finally {
    client.release();
  }
});

// ==========================================
// 7. เช็คชื่อเข้าเรียน (Check-in Class) - แก้ไขรับ Status จากอาจารย์
// ==========================================
stdRoute.post("/check-class", upload.single("leavDoc"), async (req, res) => {
  try {
    // 🔴 1. รับค่า status ที่อาจารย์ส่งมาจากหน้าเว็บด้วย
    const { classId, stdId, status } = req.body;
    const filePath = req.file ? req.file.path : null;

    if (!classId || !stdId || !status) {
      return res.status(400).json({ err: "ข้อมูลไม่ครบ กรุณาส่ง classId, stdId และ status" });
    }

    // 🔴 2. เช็คว่าวิชานี้มีอยู่จริงไหม
    const courseResult = await pool.query(
      `SELECT time_check FROM courses WHERE course_id = $1`,
      [classId]
    );

    if (courseResult.rows.length === 0) {
      return res.status(404).json({ err: "ไม่พบวิชาเรียนในระบบ" });
    }

    // 🔴 3. เช็คก่อนว่านักศึกษาคนนี้ถูกเช็คชื่อในวิชานี้ไปแล้วหรือยัง
    const existCheck = await pool.query(
      `SELECT * FROM attendance WHERE course_id = $1 AND student_id = $2`,
      [classId, stdId]
    );

    if (existCheck.rows.length > 0) {
      // ถ้ามีการเช็คชื่อไปแล้ว ให้ทำการ UPDATE แทน
      const updateQuery = `
        UPDATE attendance 
        SET status = $1, checkin_time = NOW()
        WHERE course_id = $2 AND student_id = $3
        RETURNING *
      `;
      await pool.query(updateQuery, [status, classId, stdId]);
      
      return res.status(200).json({ ok: true, msg: "อัปเดตการเช็คชื่อสำเร็จ", status });
    }

    // 🔴 4. ถ้ายังไม่เคยเช็คชื่อ ให้ INSERT ข้อมูลใหม่
    const insertQuery = `
        INSERT INTO attendance (course_id, student_id, checkin_time, status, leave_file)
        VALUES ($1, $2, NOW(), $3, $4)
        RETURNING *
      `;

    await pool.query(insertQuery, [classId, stdId, status, filePath]);

    return res.status(200).json({ ok: true, msg: "บันทึกการเช็คชื่อสำเร็จ", status });

  } catch (err) {
    console.error("Check-in Error:", err);
    res.status(500).json({ err: "เกิดข้อผิดพลาดในการเช็คชื่อ", detail: err.message });
  }
});

export default stdRoute;