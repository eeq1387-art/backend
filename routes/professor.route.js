import { Router } from "express";
import pool from "../config/pg.js";
import multer from "multer";
import path from "path";
import fs from "fs";

const pRouter = Router();

// ==========================================
// 🛠️ ตั้งค่าการอัปโหลดไฟล์รูปภาพ (Multer)
// ==========================================
const uploadDir = "uploads/profiles";
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + "-" + Math.round(Math.random() * 1e9);
    cb(null, "prof-" + uniqueSuffix + path.extname(file.originalname));
  },
});

const upload = multer({ 
  storage: storage,
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith("image/")) cb(null, true);
    else cb(new Error("อนุญาตเฉพาะรูปภาพเท่านั้น!"), false);
  },
  limits: { fileSize: 5 * 1024 * 1024 }
});

// ==========================================
// API Routes
// ==========================================

pRouter.get("/get-all-professors", async (req, res) => {
  try {
    const query = `SELECT * FROM professors ORDER BY id ASC`;
    const result = await pool.query(query);
    res.status(200).json({ message: "Success", data: result.rows });
  } catch (error) {
    res.status(500).json({ error: "Server Error" });
  }
});

pRouter.get("/get-professor/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const query = `SELECT * FROM professors WHERE id = $1`;
    const result = await pool.query(query, [id]);
    if (result.rows.length === 0) return res.status(404).json({ error: "Not Found" });
    res.status(200).json({ message: "Success", data: result.rows[0] });
  } catch (error) {
    res.status(500).json({ error: "Server Error" });
  }
});

pRouter.post("/create-professor", upload.single('profile'), async (req, res) => {
  const client = await pool.connect();
  try {
    const { fullname, phone, tel, email, username, password } = req.body;
    const phoneNumber = tel || phone || null; 
    const profilePath = req.file ? req.file.path : null;

    if (!fullname || !username || !password) {
      if (profilePath && fs.existsSync(profilePath)) fs.unlinkSync(profilePath);
      return res.status(400).json({ err: "กรุณากรอกข้อมูลให้ครบถ้วน" });
    }

    await client.query("BEGIN");
    const userExist = await client.query("SELECT * FROM users WHERE username = $1", [username]);
    if (userExist.rows.length > 0) {
      await client.query("ROLLBACK");
      if (profilePath && fs.existsSync(profilePath)) fs.unlinkSync(profilePath);
      return res.status(400).json({ err: "รหัสผู้ใช้งานนี้ถูกใช้แล้ว" });
    }

    await client.query(
      "INSERT INTO users (username, password, role_id) VALUES ($1, $2, $3)", 
      [username, password, 2]
    );

    // 🔴 Insert ใช้คำว่า phone
    const insertProfSql = `
      INSERT INTO professors (fullname, phone, email, username, password, profile)
      VALUES ($1, $2, $3, $4, $5, $6)
      RETURNING *
    `;
    const resultProf = await client.query(insertProfSql, [fullname, phoneNumber, email, username, password, profilePath]);

    await client.query("COMMIT");
    res.status(200).json({ message: "Success", data: resultProf.rows[0] });

  } catch (error) {
    await client.query("ROLLBACK");
    if (req.file && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
    res.status(500).json({ error: "Server Error" });
  } finally {
    client.release();
  }
});

// 🔴 อัปเดตข้อมูลอาจารย์ (รองรับรูปภาพ)
pRouter.put("/update-professor/:id", upload.single('profile'), async (req, res) => {
  try {
    const { id } = req.params;
    const { fullname, phone, tel, email } = req.body;
    const phoneNumber = tel || phone || null; // รับได้ทั้ง tel และ phone

    const oldData = await pool.query("SELECT profile FROM professors WHERE id = $1", [id]);
    let profilePath = null;

    if (req.file) {
      profilePath = req.file.path;
      if (oldData.rows.length > 0 && oldData.rows[0].profile) {
        const oldFile = oldData.rows[0].profile;
        if (fs.existsSync(oldFile) && oldFile !== "default.png") fs.unlinkSync(oldFile);
      }
    }

    // 🔴 แก้ไข SQL ให้ใช้คอลัมน์ phone ให้ตรงกับฐานข้อมูลของคุณ
    const query = `
      UPDATE professors 
      SET 
        fullname = COALESCE($1, fullname),
        phone = COALESCE($2, phone),
        email = COALESCE($3, email),
        profile = COALESCE($4, profile)
      WHERE id = $5
      RETURNING *
    `;

    const result = await pool.query(query, [fullname, phoneNumber, email, profilePath, id]);

    if (result.rows.length === 0) {
      if (req.file && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
      return res.status(404).json({ err: "ไม่พบข้อมูลที่ต้องการแก้ไข" });
    }

    res.status(200).json({ message: "Success", data: result.rows[0] });
  } catch (error) {
    if (req.file && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
    console.error(error);
    res.status(500).json({ error: "Server Error" });
  }
});

pRouter.delete("/delete-professor/:id", async (req, res) => {
  const client = await pool.connect();
  try {
    const { id } = req.params;
    await client.query("BEGIN");

    const findProf = await client.query("SELECT username, profile FROM professors WHERE id = $1", [id]);
    if (findProf.rows.length === 0) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "Not found" });
    }
    
    const { username, profile } = findProf.rows[0];

    await client.query("DELETE FROM professors WHERE id = $1", [id]);
    await client.query("DELETE FROM users WHERE username = $1", [username]);
    await client.query("COMMIT");

    if (profile && fs.existsSync(profile) && profile !== "default.png") {
      fs.unlinkSync(profile);
    }

    res.status(200).json({ message: "Deleted" });
  } catch (error) {
    await client.query("ROLLBACK");
    res.status(500).json({ error: "Server Error" });
  } finally {
    client.release();
  }
});

export default pRouter;