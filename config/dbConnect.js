const mysql = require('mysql2/promise');
require('dotenv').config();

const poolConfig = {
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'chatbot',
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0,
    timezone: '+00:00',   // store all datetimes as UTC
};

let pool = null;

/**
 * Returns a mysql2 connection pool (singleton).
 * Equivalent to the original connectDB() → returns a MongoDb db instance.
 */
async function connectDB() {
    if (!pool) {
        pool = mysql.createPool(poolConfig);
        // Verify the connection is alive
        const conn = await pool.getConnection();
        console.log('Connected to MySQL database successfully!');
        conn.release();
    }
    return pool;
}

module.exports = { connectDB };
