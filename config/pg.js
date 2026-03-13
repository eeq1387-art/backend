import pg from "pg";
const { Pool } = pg;

const pool = new Pool({
  user: "postgres",
  host: "localhost",
  database: "mini-project",
  password: "12345678aa",
  port: 5432,
});

export default pool;
