import { Router } from "express";
import pool from "../config/pg.js";

const subjectRoute = Router();

// ==========================================
// 1. CREATE: เพิ่มรายวิชา
// ==========================================
subjectRoute.post("/create-subject", async (req, res) => {
  try {
    let { course_id, course_name, teacher_id, time_check } = req.body;
    console.log("🚀 ~ req.body:", req.body);

    if (!course_name || !teacher_id || !time_check) {
      return res.status(400).json({ err: "กรุณากรอกข้อมูลชื่อวิชา เลือกอาจารย์ผู้สอน และตั้งเวลาเข้าเรียนให้ครบถ้วน" });
    }

    const teacher = await pool.query("SELECT fullname FROM professors WHERE id = $1", [teacher_id]);

    if (teacher.rows.length < 1) {
      return res.status(400).json({ err: "กรุณาเลือกอาจารย์ที่มีอยู่ในระบบ" });
    }

    const teacherName = teacher.rows[0].fullname;

    if (!course_id || String(course_id).trim() === "") {
      course_id = Math.floor(100000 + Math.random() * 900000);
    }

    const query = `INSERT INTO courses (course_id, course_name, teacher_name, time_check) 
                   VALUES ($1, $2, $3, $4) RETURNING *`;
    const values = [course_id, course_name, teacherName, time_check];

    const result = await pool.query(query, values);

    res.status(201).json({ message: "เพิ่มรายวิชาสำเร็จ", data: result.rows[0] });
  } catch (error) {
    console.error(error);
    if (error.code === "23505") {
      return res.status(400).json({ error: "รหัสวิชานี้มีอยู่ในระบบแล้ว กรุณาใช้รหัสอื่น" });
    }
    res.status(500).json({ error: "เกิดข้อผิดพลาดในการเพิ่มข้อมูล" });
  }
});

// ==========================================
// 2. GET ALL: ดึงข้อมูลทั้งหมด
// ==========================================
subjectRoute.get("/get-all-subjects", async (req, res) => {
  try {
    const query = `SELECT * FROM courses ORDER BY course_id ASC`;
    const result = await pool.query(query);

    res.status(200).json({ message: "ดึงข้อมูลสำเร็จ", total: result.rows.length, data: result.rows });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "เกิดข้อผิดพลาดในการดึงข้อมูล" });
  }
});

// ==========================================
// 3. GET ONE: ดึงข้อมูลรายการเดียว
// ==========================================
subjectRoute.get("/get-subject/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const query = `SELECT * FROM courses WHERE course_id = $1`;
    const result = await pool.query(query, [id]);

    if (result.rows.length === 0) {
      return res.status(404).json({ error: "ไม่พบรายวิชานี้" });
    }

    res.status(200).json({ message: "ดึงข้อมูลสำเร็จ", data: result.rows[0] });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "เกิดข้อผิดพลาดในการดึงข้อมูล" });
  }
});

// ==========================================
// 4. UPDATE: แก้ไขข้อมูล
// ==========================================
subjectRoute.put("/update-subject/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const { course_name, teacher_id, time_check } = req.body;

    if (!course_name || !teacher_id || !time_check) {
      return res.status(400).json({ error: "กรุณากรอกข้อมูลให้ครบทุกช่อง" });
    }

    const teacher = await pool.query("SELECT fullname FROM professors WHERE id = $1", [teacher_id]);

    if (teacher.rows.length === 0) {
      return res.status(404).json({ error: "ไม่พบข้อมูลอาจารย์ในระบบ" });
    }

    const teacherName = teacher.rows[0].fullname;

    const query = `UPDATE courses 
                   SET course_name = $1, teacher_name = $2, time_check = COALESCE($3, time_check)
                   WHERE course_id = $4 
                   RETURNING *`;

    const result = await pool.query(query, [course_name, teacherName, time_check, id]);

    if (result.rows.length === 0) {
      return res.status(404).json({ error: "ไม่พบรายวิชานี้" });
    }

    res.status(200).json({ message: "แก้ไขข้อมูลสำเร็จ", data: result.rows[0] });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "เกิดข้อผิดพลาดในการแก้ไขข้อมูล" });
  }
});

// ==========================================
// 5. DELETE: ลบข้อมูล
// ==========================================
subjectRoute.delete("/delete-subject/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const query = `DELETE FROM courses WHERE course_id = $1 RETURNING *`;
    const result = await pool.query(query, [id]);

    if (result.rows.length === 0) {
      return res.status(404).json({ error: "ไม่พบรายวิชานี้" });
    }

    res.status(200).json({ message: "ลบรายวิชาสำเร็จ", data: result.rows[0] });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "เกิดข้อผิดพลาดในการลบข้อมูล" });
  }
});

// ==========================================
// 6. GET CLASS DETAIL
// ==========================================
subjectRoute.get("/get-class-detail/:classId/:stdId", async (req, res) => {
  try {
    const { classId, stdId } = req.params;
    
    // ดึงประวัติการเข้าเรียน พร้อมดึงคอลัมน์ leave_file 
    const queryData = `
      SELECT
        s.student_id, s.fullname, s.major, s.username, s.std_class_id, s.profile,
        c.course_id, c.course_name, c.teacher_name, c.time_check,
        a.checkin_time, a.status, a.leave_file
      FROM attendance a
      JOIN students s ON a.student_id = s.student_id
      JOIN courses c ON a.course_id = c.course_id
      WHERE s.student_id = $1 AND c.course_id = $2
      ORDER BY a.checkin_time DESC
    `;
    const data = await pool.query(queryData, [stdId, classId]);

    // แก้บั๊กสถิติ: ใช้คำว่า 'ขาดเรียน' ให้ตรงกับที่เซฟลงฐานข้อมูล
    const statisticQuery = `
      SELECT
        COUNT(*) AS total,
        COUNT(*) FILTER (WHERE status = 'มาเรียน') AS present,
        COUNT(*) FILTER (WHERE status = 'มาสาย') AS late,
        COUNT(*) FILTER (WHERE status = 'ขาดเรียน') AS absent,
        COUNT(*) FILTER (WHERE status = 'ลา') AS leave
      FROM attendance
      WHERE student_id = $1 AND course_id = $2
    `;
    const statistics = await pool.query(statisticQuery, [stdId, classId]);

    // คำนวณเปอร์เซ็นต์
    const stats = statistics.rows[0];
    const totalCount = parseInt(stats.total) || 0;
    const presentCount = parseInt(stats.present) || 0;
    const percentage = totalCount > 0 ? (presentCount / totalCount) * 100 : 0;

    res.status(200).json({ 
      data: data.rows, 
      statistics: [{
        total: totalCount,
        present: presentCount,
        late: parseInt(stats.late) || 0,
        absent: parseInt(stats.absent) || 0,
        leave: parseInt(stats.leave) || 0,
        percentage: percentage
      }] 
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ err: "error" });
  }
});

// ==========================================
// 7. NEW API: สำหรับหน้าอาจารย์ (ดึงรายชื่อ + สถานะล่าสุด + รูปใบลา)
// ==========================================
subjectRoute.get("/get-class-students/:classId", async (req, res) => {
  const { classId } = req.params;
  try {
    // 🔴 แก้ไข: เอา s.id ออก เพื่อป้องกัน Error 'errorMissingColumn'
    const query = `
      SELECT 
        s.student_id, s.fullname, s.major, s.std_class_id, s.profile,
        a.status, a.checkin_time, a.leave_file
      FROM students s
      LEFT JOIN (
        SELECT DISTINCT ON (student_id) *
        FROM attendance
        WHERE course_id = $1
        ORDER BY student_id, checkin_time DESC
      ) a ON s.student_id = a.student_id
      ORDER BY s.student_id ASC;
    `;
    const result = await pool.query(query, [classId]);
    res.json({ data: result.rows });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Server Error" });
  }
});

export default subjectRoute;