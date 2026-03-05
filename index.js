require("dotenv").config();
const express = require("express");
const cors = require("cors");
const { v4: uuidv4 } = require("uuid");
const { connectDB } = require("./config/dbConnect.js");
const { upload } = require("./config/cloudinary.js");

const PORT = process.env.PORT || 5050;
const app = express();

// Initialise DB pool on startup
(async () => {
    try {
        await connectDB();
    } catch (error) {
        console.error("Failed to connect to MySQL on startup:", error);
    }
})();

app.use(cors());
app.use(express.json());

app.use((req, res, next) => {
    console.log(`[REQUEST] ${req.method} ${req.url}`);
    next();
});

const { swaggerUi, specs } = require("./config/swagger.js");
app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(specs));

// ─── Health check ────────────────────────────────────────────────────────────
app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
});

// ─────────────────────────────────────────────────────────────────────────────

/**
 * @swagger
 * /v1/session:
 *   post:
 *     summary: Create a new chat session
 *     tags: [Sessions]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - ai_session_id
 *             properties:
 *               ai_session_id:
 *                 type: string
 *                 description: The unique ID from the AI provider
 *                 example: "ai_ref_12345"
 *               session_token:
 *                 type: string
 *                 description: Optional auth token
 *                 example: "tok_abc123"
 *     responses:
 *       200:
 *         description: Session created successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 session_id:
 *                   type: string
 *                   format: uuid
 *                   example: "550e8400-e29b-41d4-a716-446655440000"
 *       500:
 *         description: Internal server error
 */
app.post('/v1/session', async (req, res) => {
    try {
        const pool = await connectDB();
        const session_id = uuidv4();
        const { ai_session_id, session_token } = req.body;

        await pool.execute(
            `INSERT INTO sessions (session_id, ai_session_id, session_token, created_at)
             VALUES (?, ?, ?, NOW())`,
            [session_id, ai_session_id || null, session_token || null]
        );

        res.json({ session_id });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to create session' });
    }
});

// ─────────────────────────────────────────────────────────────────────────────

/**
 * @swagger
 * /v1/sessions:
 *   get:
 *     summary: Retrieve all chat sessions
 *     responses:
 *       200:
 *         description: A list of sessions
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 sessions:
 *                   type: array
 *                   items:
 *                     type: object
 *       500:
 *         description: Server error
 */
app.get('/v1/sessions', async (req, res) => {
    try {
        const pool = await connectDB();
        const [rows] = await pool.execute(
            `SELECT * FROM sessions ORDER BY created_at DESC`
        );
        res.json({ sessions: rows });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to retrieve sessions' });
    }
});

// ─────────────────────────────────────────────────────────────────────────────

/**
 * @swagger
 * /v1/session/{session_id}:
 *   get:
 *     summary: Retrieve a chat session by ID (includes history and files)
 *     parameters:
 *       - in: path
 *         name: session_id
 *         required: true
 *         schema:
 *           type: string
 *         description: The session UUID
 *     responses:
 *       200:
 *         description: Session details with full history
 *       404:
 *         description: Session not found
 *       500:
 *         description: Server error
 */
app.get('/v1/session/:session_id', async (req, res) => {
    try {
        const { session_id } = req.params;
        const pool = await connectDB();

        // 1. Find session
        const [[session]] = await pool.execute(
            `SELECT * FROM sessions WHERE session_id = ?`,
            [session_id]
        );

        if (!session) {
            return res.status(404).json({ error: 'Session not found' });
        }

        // 2. Fetch all messages for this session
        const [messages] = await pool.execute(
            `SELECT m.id, m.role, m.content, m.timestamp,
                    GROUP_CONCAT(f.file_url ORDER BY f.id SEPARATOR '||') AS file_urls
             FROM session_messages m
             LEFT JOIN message_file_urls f ON f.message_id = m.id
             WHERE m.session_id = ?
             GROUP BY m.id
             ORDER BY m.timestamp ASC`,
            [session_id]
        );

        // 3. Fetch session-level uploaded files
        const [files] = await pool.execute(
            `SELECT file_url FROM session_files WHERE session_id = ? ORDER BY uploaded_at ASC`,
            [session_id]
        );

        // Reshape history to match original MongoDB structure
        session.history = messages.map(msg => ({
            role: msg.role,
            content: msg.content,
            timestamp: msg.timestamp,
            file_urls: msg.file_urls ? msg.file_urls.split('||') : [],
        }));

        session.files = files.map(f => f.file_url);

        res.json({ session });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to retrieve session' });
    }
});

// ─────────────────────────────────────────────────────────────────────────────

/**
 * @swagger
 * /v1/chat:
 *   post:
 *     summary: Send a message to the chatbot
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - session_id
 *               - messages
 *             properties:
 *               session_id:
 *                 type: string
 *                 example: "f47ac10b-58cc-4372-a567-0e02b2c3d479"
 *               messages:
 *                 type: array
 *                 items:
 *                   type: object
 *                   properties:
 *                     role:
 *                       type: string
 *                       example: "user"
 *                     content:
 *                       type: string
 *                       example: "hello"
 *                     file_urls:
 *                       type: array
 *                       items:
 *                         type: string
 *     responses:
 *       200:
 *         description: Chatbot response
 *       500:
 *         description: Server error
 */
app.post('/v1/chat', async (req, res) => {
    try {
        const pool = await connectDB();
        const timestamp = new Date().toISOString();
        const { session_id, messages } = req.body;

        if (session_id && Array.isArray(messages) && messages.length > 0) {
            // Upsert session if it doesn't exist yet (mirrors MongoDB upsert: true)
            await pool.execute(
                `INSERT IGNORE INTO sessions (session_id, created_at) VALUES (?, NOW())`,
                [session_id]
            );

            const conn = await pool.getConnection();
            try {
                await conn.beginTransaction();

                for (const msg of messages) {
                    // Insert message row
                    const [result] = await conn.execute(
                        `INSERT INTO session_messages (session_id, role, content, timestamp)
                         VALUES (?, ?, ?, ?)`,
                        [session_id, msg.role, msg.content, new Date(timestamp)]
                    );

                    const messageId = result.insertId;

                    // Insert any attached file URLs
                    const fileUrls = msg.file_urls || [];
                    for (const url of fileUrls) {
                        await conn.execute(
                            `INSERT INTO message_file_urls (message_id, file_url) VALUES (?, ?)`,
                            [messageId, url]
                        );
                    }
                }

                await conn.commit();
            } catch (error) {
                await conn.rollback();
                console.error("Lỗi cập nhật DB:", error);
            } finally {
                conn.release();
            }
        }

        res.json({ created_at: timestamp });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Chat failed' });
    }
});

// ─────────────────────────────────────────────────────────────────────────────

/**
 * @swagger
 * /v1/upload:
 *   post:
 *     summary: Upload files to a session
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             properties:
 *               session_id:
 *                 type: string
 *                 description: Session ID to associate files with
 *               files:
 *                 type: array
 *                 items:
 *                   type: string
 *                   format: binary
 *     responses:
 *       200:
 *         description: Files uploaded successfully
 *       400:
 *         description: No files uploaded
 *       500:
 *         description: Upload failed
 */
app.post('/v1/upload', upload.array('files'), async (req, res) => {
    try {
        const pool = await connectDB();
        const { session_id } = req.body;
        const files = req.files;

        if (!files || files.length === 0) {
            return res.status(400).json({ error: 'No files uploaded.' });
        }

        const fileUrls = files.map(f => f.path);

        if (session_id) {
            const conn = await pool.getConnection();
            try {
                await conn.beginTransaction();
                for (const url of fileUrls) {
                    await conn.execute(
                        `INSERT INTO session_files (session_id, file_url, folder, resource_type)
                         VALUES (?, ?, 'chatbot_files', 'auto')`,
                        [session_id, url]
                    );
                }
                await conn.commit();
            } catch (err) {
                await conn.rollback();
                throw err;
            } finally {
                conn.release();
            }
        }

        res.json({
            success: true,
            data: fileUrls,
            message: 'Uploaded to Cloudinary successfully'
        });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Upload failed' });
    }
});

// ─── Global error handler ─────────────────────────────────────────────────────
app.use((err, _req, res, _next) => {
    console.error(err);
    res.status(500).send("Uh oh! An unexpected error occured.");
});

// ─── Start server ─────────────────────────────────────────────────────────────
app.listen(PORT, async () => {
    try {
        await connectDB();
    } catch (e) {
        console.error("Failed to connect DB initially", e);
    }
    console.log(`Server is running on port: ${PORT}`);
});
