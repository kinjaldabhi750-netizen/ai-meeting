const express = require("express");
const crypto = require("crypto");
const { Pool } = require("pg");
const app = express();
app.use(express.json({ limit: "10mb" }));

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }
});

async function initDB() {
  await pool.query(`CREATE TABLE IF NOT EXISTS app_users (
    id SERIAL PRIMARY KEY, name TEXT, email TEXT UNIQUE, password TEXT
  )`);
  await pool.query(`ALTER TABLE app_users
    ADD COLUMN IF NOT EXISTS name TEXT,
    ADD COLUMN IF NOT EXISTS email TEXT,
    ADD COLUMN IF NOT EXISTS password TEXT,
    ADD COLUMN IF NOT EXISTS photo TEXT,
    ADD COLUMN IF NOT EXISTS last_seen TIMESTAMP,
    ADD COLUMN IF NOT EXISTS typing_to TEXT,
    ADD COLUMN IF NOT EXISTS typing_at TIMESTAMP,
    ADD COLUMN IF NOT EXISTS hide_last_seen BOOLEAN DEFAULT FALSE`);
  await pool.query(`CREATE TABLE IF NOT EXISTS messages (
    id SERIAL PRIMARY KEY, sender TEXT, receiver TEXT, text TEXT,
    created_at TIMESTAMP DEFAULT NOW()
  )`);
  await pool.query(`ALTER TABLE messages
    ADD COLUMN IF NOT EXISTS sender TEXT,
    ADD COLUMN IF NOT EXISTS receiver TEXT,
    ADD COLUMN IF NOT EXISTS text TEXT,
    ADD COLUMN IF NOT EXISTS created_at TIMESTAMP DEFAULT NOW(),
    ADD COLUMN IF NOT EXISTS seen BOOLEAN DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS image TEXT,
    ADD COLUMN IF NOT EXISTS audio TEXT,
    ADD COLUMN IF NOT EXISTS reply_to TEXT,
    ADD COLUMN IF NOT EXISTS file_name TEXT,
    ADD COLUMN IF NOT EXISTS file_data TEXT,
    ADD COLUMN IF NOT EXISTS deleted BOOLEAN DEFAULT FALSE`);
  await pool.query(`CREATE TABLE IF NOT EXISTS group_messages (
    id SERIAL PRIMARY KEY, sender TEXT, sender_name TEXT,
    text TEXT, image TEXT, audio TEXT,
    created_at TIMESTAMP DEFAULT NOW()
  )`);
  await pool.query(`ALTER TABLE group_messages
    ADD COLUMN IF NOT EXISTS sender TEXT,
    ADD COLUMN IF NOT EXISTS sender_name TEXT,
    ADD COLUMN IF NOT EXISTS text TEXT,
    ADD COLUMN IF NOT EXISTS image TEXT,
    ADD COLUMN IF NOT EXISTS audio TEXT,
    ADD COLUMN IF NOT EXISTS created_at TIMESTAMP DEFAULT NOW()`);
  await pool.query(`CREATE TABLE IF NOT EXISTS chat_clears (
    email TEXT, other TEXT, up_to_id INT DEFAULT 0,
    PRIMARY KEY (email, other)
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS contacts (
    owner TEXT, contact_email TEXT, saved_name TEXT,
    PRIMARY KEY (owner, contact_email)
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS reactions (
    message_id INT, email TEXT, emoji TEXT,
    PRIMARY KEY (message_id, email)
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS blocks (
    blocker TEXT, blocked TEXT,
    PRIMARY KEY (blocker, blocked)
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS polls (
    id SERIAL PRIMARY KEY, question TEXT, option1 TEXT, option2 TEXT,
    created_by TEXT, created_at TIMESTAMP DEFAULT NOW()
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS poll_votes (
    poll_id INT, email TEXT, choice INT,
    PRIMARY KEY (poll_id, email)
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS meetings (
    id SERIAL PRIMARY KEY, title TEXT, date TEXT, time TEXT, host TEXT,
    created_at TIMESTAMP DEFAULT NOW()
  )`);
  await pool.query(`ALTER TABLE meetings
    ADD COLUMN IF NOT EXISTS title TEXT,
    ADD COLUMN IF NOT EXISTS date TEXT,
    ADD COLUMN IF NOT EXISTS time TEXT,
    ADD COLUMN IF NOT EXISTS host TEXT,
    ADD COLUMN IF NOT EXISTS created_at TIMESTAMP DEFAULT NOW(),
    ADD COLUMN IF NOT EXISTS full_name TEXT,
    ADD COLUMN IF NOT EXISTS gender TEXT,
    ADD COLUMN IF NOT EXISTS username TEXT,
    ADD COLUMN IF NOT EXISTS meeting_password TEXT,
    ADD COLUMN IF NOT EXISTS department TEXT,
    ADD COLUMN IF NOT EXISTS location TEXT,
    ADD COLUMN IF NOT EXISTS reminded BOOLEAN DEFAULT FALSE`);
  await pool.query(`CREATE TABLE IF NOT EXISTS summaries (
    id SERIAL PRIMARY KEY, email TEXT, title TEXT, notes TEXT, summary TEXT,
    created_at TIMESTAMP DEFAULT NOW()
  )`);
  await pool.query(`ALTER TABLE summaries
    ADD COLUMN IF NOT EXISTS email TEXT,
    ADD COLUMN IF NOT EXISTS title TEXT,
    ADD COLUMN IF NOT EXISTS notes TEXT,
    ADD COLUMN IF NOT EXISTS summary TEXT,
    ADD COLUMN IF NOT EXISTS created_at TIMESTAMP DEFAULT NOW()`);
  console.log("Database ready");
}

const otps = {};
const resets = {};
const hash = p => crypto.createHash("sha256").update(p).digest("hex");
const makeOtp = () => Math.floor(100000 + Math.random() * 900000).toString();
const findUser = async email => {
  const r = await pool.query("SELECT * FROM app_users WHERE email=$1", [email]);
  return r.rows[0];
};

async function sendMail(email, subject, html) {
  const res = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: { "api-key": process.env.BREVO_API_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({
      sender: { email: process.env.EMAIL_USER, name: "AI Meeting" },
      to: [{ email }], subject, htmlContent: html
    })
  });
  if (!res.ok) throw new Error(await res.text());
}
const sendOTP = (email, otp) =>
  sendMail(email, "Your OTP Code", `<h2>Your OTP is: ${otp}</h2><p>This OTP is valid for 5 minutes.</p>`);

setInterval(async () => {
  try {
    const r = await pool.query("SELECT * FROM meetings WHERE reminded=FALSE AND host IS NOT NULL");
    for (const m of r.rows) {
      const when = Date.parse(m.date + "T" + m.time + ":00+05:30");
      const diff = when - Date.now();
      if (diff > 0 && diff <= 60 * 60 * 1000) {
        await sendMail(m.host, "Meeting Reminder: " + m.title,
          `<h2>${m.title}</h2><p>Your meeting is on ${m.date} at ${m.time}.</p>`);
        await pool.query("UPDATE meetings SET reminded=TRUE WHERE id=$1", [m.id]);
      }
    }
  } catch (e) { console.log("Reminder error:", e.message); }
}, 60000);

app.post("/send-otp", async (req, res) => {
  try {
    const { name, email, password } = req.body;
    if (!name || !email || !password) return res.json({ ok:false, msg:"Please fill all fields" });
    if (await findUser(email)) return res.json({ ok:false, msg:"This email is already registered. Please login." });
    const otp = makeOtp();
    otps[email] = { otp, time: Date.now(), name, pass: hash(password) };
    await sendOTP(email, otp);
    res.json({ ok:true, msg:"OTP sent. Please check your email." });
  } catch (e) { res.json({ ok:false, msg:"OTP could not be sent. Please try again." }); }
});

app.post("/verify-otp", async (req, res) => {
  try {
    const { email, otp } = req.body;
    const data = otps[email];
    if (!data) return res.json({ ok:false, msg:"Please request an OTP first" });
    if (Date.now() - data.time > 5 * 60 * 1000) return res.json({ ok:false, msg:"OTP expired. Please request a new one." });
    if (data.otp !== otp) return res.json({ ok:false, msg:"Wrong OTP" });
    await pool.query("INSERT INTO app_users (name, email, password) VALUES ($1,$2,$3)",
      [data.name, email, data.pass]);
    delete otps[email];
    res.json({ ok:true, msg:"Account created. Now please login." });
  } catch (e) { res.json({ ok:false, msg:"Account could not be saved. Please try again." }); }
});

app.post("/login", async (req, res) => {
  try {
    const { email, password } = req.body;
    const u = await findUser(email);
    if (!u || u.password !== hash(password || "")) return res.json({ ok:false, msg:"Wrong email or password" });
    res.json({ ok:true, msg:"Welcome " + u.name, name:u.name, email:u.email });
  } catch (e) { res.json({ ok:false, msg:"Login failed. Please try again." }); }
});

app.post("/forgot-otp", async (req, res) => {
  try {
    const { email } = req.body;
    if (!email) return res.json({ ok:false, msg:"Please enter your email" });
    if (!(await findUser(email))) return res.json({ ok:false, msg:"No account found with this email" });
    const otp = makeOtp();
    resets[email] = { otp, time: Date.now() };
    await sendOTP(email, otp);
    res.json({ ok:true, msg:"OTP sent. Please check your email." });
  } catch (e) { res.json({ ok:false, msg:"OTP could not be sent. Please try again." }); }
});

app.post("/reset-password", async (req, res) => {
  try {
    const { email, otp, password } = req.body;
    const data = resets[email];
    if (!data) return res.json({ ok:false, msg:"Please request an OTP first" });
    if (Date.now() - data.time > 5 * 60 * 1000) return res.json({ ok:false, msg:"OTP expired. Please request a new one." });
    if (data.otp !== otp) return res.json({ ok:false, msg:"Wrong OTP" });
    if (!password) return res.json({ ok:false, msg:"Please enter a new password" });
    await pool.query("UPDATE app_users SET password=$1 WHERE email=$2", [hash(password), email]);
    delete resets[email];
    res.json({ ok:true, msg:"Password changed. Now please login." });
  } catch (e) { res.json({ ok:false, msg:"Password could not be changed." }); }
});

app.post("/update-name", async (req, res) => {
  try {
    const { email, name } = req.body;
    if (!name) return res.json({ ok:false, msg:"Please enter your name" });
    await pool.query("UPDATE app_users SET name=$1 WHERE email=$2", [name, email]);
    res.json({ ok:true, msg:"Name updated", name });
  } catch (e) { res.json({ ok:false, msg:"Name could not be updated" }); }
});

app.post("/change-password", async (req, res) => {
  try {
    const { email, currentPassword, newPassword } = req.body;
    const u = await findUser(email);
    if (!u || u.password !== hash(currentPassword || ""))
      return res.json({ ok:false, msg:"Current password is wrong" });
    if (!newPassword) return res.json({ ok:false, msg:"Please enter a new password" });
    await pool.query("UPDATE app_users SET password=$1 WHERE email=$2", [hash(newPassword), email]);
    res.json({ ok:true, msg:"Password changed" });
  } catch (e) { res.json({ ok:false, msg:"Password could not be changed" }); }
});

app.post("/upload-photo", async (req, res) => {
  try {
    const { email, photo } = req.body;
    if (!photo) return res.json({ ok:false, msg:"Please select a photo" });
    await pool.query("UPDATE app_users SET photo=$1 WHERE email=$2", [photo, email]);
    res.json({ ok:true, msg:"Photo updated" });
  } catch (e) { res.json({ ok:false, msg:"Photo could not be saved" }); }
});

app.get("/me", async (req, res) => {
  try {
    const u = await findUser(req.query.me);
    res.json({ ok:true, name:u ? u.name : "", photo:u ? u.photo : null,
      hideLastSeen: u ? !!u.hide_last_seen : false });
  } catch (e) { res.json({ ok:false }); }
});

app.post("/toggle-privacy", async (req, res) => {
  try {
    const u = await findUser(req.body.email);
    const val = !(u && u.hide_last_seen);
    await pool.query("UPDATE app_users SET hide_last_seen=$1 WHERE email=$2", [val, req.body.email]);
    res.json({ ok:true, hideLastSeen:val,
      msg: val ? "Last seen hidden" : "Last seen visible" });
  } catch (e) { res.json({ ok:false, msg:"Could not change" }); }
});

app.post("/add-contact", async (req, res) => {
  try {
    const { owner, email, savedName } = req.body;
    if (!email || !savedName) return res.json({ ok:false, msg:"Please enter name and email" });
    if (email === owner) return res.json({ ok:false, msg:"You cannot add yourself" });
    const u = await findUser(email);
    if (!u) return res.json({ ok:false, msg:"No account found with this email. Ask them to create an account first." });
    await pool.query(
      `INSERT INTO contacts (owner, contact_email, saved_name) VALUES ($1,$2,$3)
       ON CONFLICT (owner, contact_email) DO UPDATE SET saved_name=$3`,
      [owner, email, savedName]
    );
    res.json({ ok:true, msg:"Contact saved" });
  } catch (e) { res.json({ ok:false, msg:"Contact could not be saved" }); }
});

app.post("/delete-user", async (req, res) => {
  try {
    const { email } = req.body;
    await pool.query("DELETE FROM messages WHERE sender=$1 OR receiver=$1", [email]);
    await pool.query("DELETE FROM group_messages WHERE sender=$1", [email]);
    await pool.query("DELETE FROM contacts WHERE owner=$1 OR contact_email=$1", [email]);
    await pool.query("DELETE FROM blocks WHERE blocker=$1 OR blocked=$1", [email]);
    await pool.query("DELETE FROM app_users WHERE email=$1", [email]);
    res.json({ ok:true });
  } catch (e) { res.json({ ok:false, msg:"Error: " + e.message }); }
});

app.post("/delete-contact", async (req, res) => {
  try {
    await pool.query(
      "DELETE FROM contacts WHERE owner=$1 AND contact_email=$2",
      [req.body.owner, req.body.email]);
    res.json({ ok:true });
  } catch (e) { res.json({ ok:false }); }
});

app.post("/toggle-block", async (req, res) => {
  try {
    const { me, other } = req.body;
    const r = await pool.query(
      "SELECT * FROM blocks WHERE blocker=$1 AND blocked=$2", [me, other]);
    if (r.rows.length) {
      await pool.query("DELETE FROM blocks WHERE blocker=$1 AND blocked=$2", [me, other]);
      return res.json({ ok:true, blocked:false });
    }
    await pool.query("INSERT INTO blocks (blocker, blocked) VALUES ($1,$2)", [me, other]);
    res.json({ ok:true, blocked:true });
  } catch (e) { res.json({ ok:false }); }
});

app.post("/react", async (req, res) => {
  try {
    const { id, email, emoji } = req.body;
    await pool.query(
      `INSERT INTO reactions (message_id, email, emoji) VALUES ($1,$2,$3)
       ON CONFLICT (message_id, email) DO UPDATE SET emoji=$3`,
      [id, email, emoji]
    );
    res.json({ ok:true });
  } catch (e) { res.json({ ok:false }); }
});

app.post("/create-poll", async (req, res) => {
  try {
    const { question, option1, option2, createdBy } = req.body;
    if (!question || !option1 || !option2)
      return res.json({ ok:false, msg:"Fill question and both options" });
    await pool.query(
      "INSERT INTO polls (question, option1, option2, created_by) VALUES ($1,$2,$3,$4)",
      [question, option1, option2, createdBy]);
    res.json({ ok:true });
  } catch (e) { res.json({ ok:false, msg:"Poll could not be created" }); }
});

app.get("/polls", async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT p.*,
        (SELECT COUNT(*) FROM poll_votes WHERE poll_id=p.id AND choice=1) AS votes1,
        (SELECT COUNT(*) FROM poll_votes WHERE poll_id=p.id AND choice=2) AS votes2,
        (SELECT choice FROM poll_votes WHERE poll_id=p.id AND email=$1) AS my_choice
       FROM polls p ORDER BY p.id DESC`, [req.query.me || ""]);
    res.json({ ok:true, polls:r.rows });
  } catch (e) { res.json({ ok:false, polls:[] }); }
});

app.post("/vote", async (req, res) => {
  try {
    await pool.query(
      `INSERT INTO poll_votes (poll_id, email, choice) VALUES ($1,$2,$3)
       ON CONFLICT (poll_id, email) DO UPDATE SET choice=$3`,
      [req.body.pollId, req.body.email, req.body.choice]);
    res.json({ ok:true });
  } catch (e) { res.json({ ok:false }); }
});

app.post("/delete-poll", async (req, res) => {
  try {
    await pool.query("DELETE FROM poll_votes WHERE poll_id=$1", [req.body.id]);
    await pool.query("DELETE FROM polls WHERE id=$1", [req.body.id]);
    res.json({ ok:true });
  } catch (e) { res.json({ ok:false }); }
});

app.post("/ping", async (req, res) => {
  try {
    await pool.query(
      "UPDATE app_users SET last_seen=NOW(), typing_to=$1, typing_at=NOW() WHERE email=$2",
      [req.body.typingTo || null, req.body.email]
    );
    res.json({ ok:true });
  } catch (e) { res.json({ ok:false }); }
});

app.get("/unread", async (req, res) => {
  try {
    const r = await pool.query(
      "SELECT COUNT(*) AS c FROM messages WHERE receiver=$1 AND seen=FALSE", [req.query.me]
    );
    res.json({ ok:true, count:Number(r.rows[0].c) });
  } catch (e) { res.json({ ok:false, count:0 }); }
});

app.get("/users", async (req, res) => {
  try {
    const me = req.query.me || "";
    const r = await pool.query(
      `SELECT u.name, u.email, u.photo, u.last_seen, u.typing_to, u.typing_at,
        (SELECT saved_name FROM contacts
         WHERE owner=$1 AND contact_email=u.email) AS saved_name,
        EXISTS (SELECT 1 FROM blocks WHERE blocker=$1 AND blocked=u.email) AS blocked_by_me,
        CASE WHEN u.hide_last_seen THEN NULL
             ELSE EXTRACT(EPOCH FROM u.last_seen) * 1000 END AS last_seen_ms,
        EXTRACT(EPOCH FROM u.typing_at) * 1000 AS typing_ms,
        (SELECT COUNT(*) FROM messages
         WHERE sender=u.email AND receiver=$1 AND seen=FALSE) AS unread_count,
        (SELECT sender FROM messages
         WHERE (sender=$1 AND receiver=u.email) OR (sender=u.email AND receiver=$1)
         ORDER BY id DESC LIMIT 1) AS last_sender,
        (SELECT seen FROM messages
         WHERE (sender=$1 AND receiver=u.email) OR (sender=u.email AND receiver=$1)
         ORDER BY id DESC LIMIT 1) AS last_seen_flag,
        (SELECT text FROM messages
         WHERE (sender=$1 AND receiver=u.email) OR (sender=u.email AND receiver=$1)
         ORDER BY id DESC LIMIT 1) AS last_text,
        (SELECT created_at FROM messages
         WHERE (sender=$1 AND receiver=u.email) OR (sender=u.email AND receiver=$1)
         ORDER BY id DESC LIMIT 1) AS last_time
       FROM app_users u WHERE u.email <> $1
       ORDER BY last_time DESC NULLS LAST, u.name`, [me]
    );
    res.json({ ok:true, users:r.rows });
  } catch (e) { res.json({ ok:false, users:[] }); }
});

app.get("/messages", async (req, res) => {
  try {
    await pool.query(
      "UPDATE messages SET seen=TRUE WHERE sender=$1 AND receiver=$2 AND seen=FALSE",
      [req.query.other, req.query.me]
    );
    const r = await pool.query(
      `SELECT id, sender, receiver, text, image, audio, reply_to,
              file_name, file_data, deleted, created_at, seen,
              (SELECT string_agg(emoji, ' ') FROM reactions
               WHERE message_id=messages.id) AS reactions
       FROM messages
       WHERE ((sender=$1 AND receiver=$2) OR (sender=$2 AND receiver=$1))
       AND id > COALESCE(
         (SELECT up_to_id FROM chat_clears WHERE email=$1 AND other=$2), 0)
       ORDER BY id`, [req.query.me, req.query.other]
    );
    res.json({ ok:true, messages:r.rows });
  } catch (e) { res.json({ ok:false, messages:[] }); }
});

app.post("/send-message", async (req, res) => {
  try {
    const { sender, receiver, text, image, audio, replyTo, fileName, fileData } = req.body;
    if (!sender || !receiver || (!text && !image && !audio && !fileData))
      return res.json({ ok:false });
    const b = await pool.query(
      "SELECT * FROM blocks WHERE blocker=$1 AND blocked=$2", [receiver, sender]);
    if (b.rows.length) return res.json({ ok:false, blocked:true });
    const b2 = await pool.query(
      "SELECT * FROM blocks WHERE blocker=$1 AND blocked=$2", [sender, receiver]);
    if (b2.rows.length) return res.json({ ok:false, blocked:true });
    await pool.query(
      `INSERT INTO messages (sender, receiver, text, image, audio, reply_to, file_name, file_data)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [sender, receiver, text || "", image || null, audio || null,
       replyTo || null, fileName || null, fileData || null]
    );
    res.json({ ok:true });
  } catch (e) { res.json({ ok:false }); }
});

app.post("/edit-message", async (req, res) => {
  try {
    const { id, me, text } = req.body;
    if (!text) return res.json({ ok:false });
    await pool.query(
      "UPDATE messages SET text=$1 WHERE id=$2 AND sender=$3 AND deleted=FALSE",
      [text, id, me]);
    res.json({ ok:true });
  } catch (e) { res.json({ ok:false }); }
});

app.post("/delete-message", async (req, res) => {
  try {
    await pool.query(
      `UPDATE messages SET text='This message was deleted', image=NULL, audio=NULL,
       file_name=NULL, file_data=NULL, deleted=TRUE WHERE id=$1 AND sender=$2`,
      [req.body.id, req.body.me]
    );
    res.json({ ok:true });
  } catch (e) { res.json({ ok:false }); }
});

app.post("/clear-chat", async (req, res) => {
  try {
    const { me, other } = req.body;
    const r = await pool.query(
      `SELECT COALESCE(MAX(id),0) AS max_id FROM messages
       WHERE (sender=$1 AND receiver=$2) OR (sender=$2 AND receiver=$1)`,
      [me, other]
    );
    await pool.query(
      `INSERT INTO chat_clears (email, other, up_to_id) VALUES ($1,$2,$3)
       ON CONFLICT (email, other) DO UPDATE SET up_to_id=$3`,
      [me, other, r.rows[0].max_id]
    );
    res.json({ ok:true });
  } catch (e) { res.json({ ok:false }); }
});

app.get("/group-messages", async (req, res) => {
  try {
    const r = await pool.query("SELECT * FROM group_messages ORDER BY id");
    res.json({ ok:true, messages:r.rows });
  } catch (e) { res.json({ ok:false, messages:[] }); }
});

app.post("/send-group-message", async (req, res) => {
  try {
    const { sender, senderName, text, image, audio } = req.body;
    if (!sender || (!text && !image && !audio)) return res.json({ ok:false });
    await pool.query(
      "INSERT INTO group_messages (sender, sender_name, text, image, audio) VALUES ($1,$2,$3,$4,$5)",
      [sender, senderName, text || "", image || null, audio || null]
    );
    res.json({ ok:true });
  } catch (e) { res.json({ ok:false }); }
});

app.post("/delete-group-message", async (req, res) => {
  try {
    await pool.query(
      "DELETE FROM group_messages WHERE id=$1 AND sender=$2",
      [req.body.id, req.body.me]);
    res.json({ ok:true });
  } catch (e) { res.json({ ok:false }); }
});

app.post("/create-meeting", async (req, res) => {
  try {
    const { title, date, time, host, fullName, gender, username, password, confirmPassword, department, location } = req.body;
    if (!fullName || !title || !date || !time || !gender || !username || !password || !department || !location)
      return res.json({ ok:false, msg:"Please fill all fields" });
    if (password !== confirmPassword)
      return res.json({ ok:false, msg:"Password and Confirm Password do not match" });
    await pool.query(
      `INSERT INTO meetings
       (title, date, time, host, full_name, gender, username, meeting_password, department, location)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [title, date, time, host, fullName, gender, username, hash(password), department, location]
    );
    res.json({ ok:true, msg:"Meeting scheduled" });
  } catch (e) {
    console.log("Create meeting error:", e.message);
    res.json({ ok:false, msg:"Error: " + e.message });
  }
});

app.post("/update-meeting", async (req, res) => {
  try {
    const { id, title, date, time, fullName, gender, username, password, confirmPassword, department, location } = req.body;
    if (!fullName || !title || !date || !time || !gender || !username || !department || !location)
      return res.json({ ok:false, msg:"Please fill all fields" });
    if (password && password !== confirmPassword)
      return res.json({ ok:false, msg:"Password and Confirm Password do not match" });
    if (password) {
      await pool.query(
        `UPDATE meetings SET title=$1, date=$2, time=$3, full_name=$4, gender=$5,
         username=$6, meeting_password=$7, department=$8, location=$9, reminded=FALSE WHERE id=$10`,
        [title, date, time, fullName, gender, username, hash(password), department, location, id]
      );
    } else {
      await pool.query(
        `UPDATE meetings SET title=$1, date=$2, time=$3, full_name=$4, gender=$5,
         username=$6, department=$7, location=$8, reminded=FALSE WHERE id=$9`,
        [title, date, time, fullName, gender, username, department, location, id]
      );
    }
    res.json({ ok:true, msg:"Meeting updated" });
  } catch (e) {
    console.log("Update meeting error:", e.message);
    res.json({ ok:false, msg:"Error: " + e.message });
  }
});

app.get("/meetings", async (req, res) => {
  try {
    const r = await pool.query("SELECT * FROM meetings ORDER BY date, time");
    res.json({ ok:true, meetings:r.rows });
  } catch (e) { res.json({ ok:false, meetings:[] }); }
});

app.post("/delete-meeting", async (req, res) => {
  try {
    await pool.query("DELETE FROM meetings WHERE id=$1", [req.body.id]);
    res.json({ ok:true });
  } catch (e) { res.json({ ok:false }); }
});

function makeSummary(text) {
  const sentences = text.replace(/\s+/g, " ").match(/[^.!?]+[.!?]+/g) || [text];
  const clean = sentences.map(s => s.trim()).filter(s => s.length > 15);
  if (clean.length <= 3) return clean.map(s => "- " + s).join("\n");
  const words = {};
  text.toLowerCase().replace(/[^a-z0-9 ]/g, "").split(" ")
    .forEach(w => { if (w.length > 3) words[w] = (words[w] || 0) + 1; });
  const scored = clean.map((s, i) => ({
    s, i, score: s.toLowerCase().split(" ").reduce((a, w) => a + (words[w] || 0), 0)
  }));
  return scored.sort((a, b) => b.score - a.score).slice(0, 3)
    .sort((a, b) => a.i - b.i).map(x => "- " + x.s).join("\n");
}

app.post("/summarize", async (req, res) => {
  try {
    const { email, title, notes } = req.body;
    if (!notes || notes.trim().length < 30)
      return res.json({ ok:false, msg:"Please write longer meeting notes" });
    const summary = makeSummary(notes);
    await pool.query(
      "INSERT INTO summaries (email, title, notes, summary) VALUES ($1,$2,$3,$4)",
      [email, title || "Meeting Summary", notes, summary]
    );
    res.json({ ok:true, summary });
  } catch (e) { res.json({ ok:false, msg:"Summary could not be made" }); }
});

app.get("/summaries", async (req, res) => {
  try {
    const r = await pool.query(
      "SELECT * FROM summaries WHERE email=$1 ORDER BY id DESC", [req.query.me]
    );
    res.json({ ok:true, summaries:r.rows });
  } catch (e) { res.json({ ok:false, summaries:[] }); }
});

app.post("/delete-summary", async (req, res) => {
  try {
    await pool.query(
      "DELETE FROM summaries WHERE id=$1 AND email=$2",
      [req.body.id, req.body.email]);
    res.json({ ok:true });
  } catch (e) { res.json({ ok:false }); }
});

app.get("/", (req, res) => res.send(`<!DOCTYPE html>
<html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<title>AI Meeting Assistant</title>
<style>
body{margin:0;font-family:Arial;background:#075e54;color:#fff;display:flex;justify-content:center;align-items:center;min-height:100vh}
.box{background:#fff;color:#111;padding:30px;border-radius:16px;width:90%;max-width:380px;text-align:center}
input{width:100%;padding:12px;margin:8px 0;border:1px solid #ddd;border-radius:24px;box-sizing:border-box}
button{width:100%;padding:12px;margin:8px 0;border:0;border-radius:24px;background:#25d366;color:#fff;font-size:16px;cursor:pointer}
#msg{color:#075e54;min-height:20px}
a{color:#128c7e;cursor:pointer}
</style></head><body>
<div class="box">
<h1>AI Meeting</h1>
<h3 id="title">Create Account</h3>
<input id="name" placeholder="Full Name">
<input id="email" type="email" placeholder="Email">
<input id="password" type="password" placeholder="Password">
<button id="mainBtn" onclick="mainAction()">Send OTP</button>
<div id="otpBox" style="display:none">
<input id="otp" placeholder="Enter 6-digit OTP">
<button id="otpBtn" onclick="otpAction()">Verify OTP</button>
</div>
<p id="msg"></p>
<p id="switch">Already have an account? <a onclick="showLogin()">Login</a></p>
<p id="forgot" style="display:none"><a onclick="showForgot()">Forgot Password?</a></p>
</div>
<script>
let mode="signup";
const v=id=>document.getElementById(id).value.trim();
const say=t=>document.getElementById("msg").innerText=t;
const el=id=>document.getElementById(id);
async function post(url,data){
  const r=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)});
  return r.json();
}
async function mainAction(){
  if(mode==="login"){
    const d=await post("/login",{email:v("email"),password:v("password")});
    say(d.msg);
    if(d.ok){
      localStorage.setItem("name", d.name);
      localStorage.setItem("email", d.email);
      location.href="/dashboard";
    }
    return;
  }
  if(mode==="forgot"){
    say("Sending OTP, please wait...");
    const d=await post("/forgot-otp",{email:v("email")});
    say(d.msg);
    if(d.ok){ el("otpBox").style.display="block"; el("password").style.display="block"; el("password").placeholder="New Password"; }
    return;
  }
  say("Sending OTP, please wait...");
  const d=await post("/send-otp",{name:v("name"),email:v("email"),password:v("password")});
  say(d.msg);
  if(d.ok) el("otpBox").style.display="block";
}
async function otpAction(){
  if(mode==="forgot"){
    const d=await post("/reset-password",{email:v("email"),otp:v("otp"),password:v("password")});
    say(d.msg);
    if(d.ok) showLogin();
    return;
  }
  const d=await post("/verify-otp",{email:v("email"),otp:v("otp")});
  say(d.msg);
  if(d.ok) showLogin();
}
function showLogin(){
  mode="login";
  el("title").innerText="Login";
  el("name").style.display="none";
  el("otpBox").style.display="none";
  el("password").style.display="block";
  el("password").placeholder="Password";
  el("mainBtn").innerText="Login";
  el("switch").innerHTML='New user? <a onclick="location.reload()">Create Account</a>';
  el("forgot").style.display="block";
}
function showForgot(){
  mode="forgot";
  el("title").innerText="Forgot Password";
  el("name").style.display="none";
  el("otpBox").style.display="none";
  el("password").style.display="none";
  el("otpBtn").innerText="Change Password";
  el("mainBtn").innerText="Send OTP";
  el("switch").innerHTML='Remember your password? <a onclick="showLogin()">Login</a>';
  el("forgot").style.display="none";
  say("");
}
</script></body></html>`));

app.get("/dashboard", (req, res) => res.send(`<!DOCTYPE html>
<html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Dashboard - AI Meeting</title>
<style>
*{box-sizing:border-box}
body{margin:0;font-family:'Segoe UI',Arial;background:linear-gradient(135deg,#eef2ff,#f8fafc 40%,#fdf4ff);display:flex}
.sidebar{width:230px;min-height:100vh;background:linear-gradient(180deg,#312e81,#1e293b 45%,#0f172a);color:#cbd5e1;padding:22px 14px;position:sticky;top:0;height:100vh;overflow-y:auto}
.logo{color:#fff;font-size:20px;font-weight:bold;padding:4px 10px 22px}
.menu a{display:block;color:#cbd5e1;text-decoration:none;padding:12px 14px;border-radius:10px;margin:4px 0;font-size:15px;cursor:pointer;transition:.2s}
.menu a:hover{background:rgba(255,255,255,.1);color:#fff;transform:translateX(4px)}
.menu a.active{background:linear-gradient(135deg,#6366f1,#a855f7);color:#fff}
.badge{background:#ef4444;color:#fff;border-radius:12px;padding:1px 8px;font-size:12px;margin-left:6px;display:none}
.main{flex:1;padding:20px 28px;min-width:0}
.topbar{display:flex;justify-content:space-between;align-items:center;gap:16px}
.topbar h2{margin:0;font-size:23px;color:#1e293b}
.search{flex:1;max-width:420px;padding:12px 18px;border:1px solid #e2e8f0;border-radius:24px;outline:none;background:#fff}
.profile{display:flex;align-items:center;gap:10px;font-weight:600;color:#1e293b;background:#fff;padding:6px 14px 6px 6px;border-radius:24px}
.avatar{width:40px;height:40px;border-radius:50%;background:linear-gradient(135deg,#6366f1,#a855f7);color:#fff;display:flex;align-items:center;justify-content:center;font-weight:bold;overflow:hidden}
.avatar img{width:100%;height:100%;object-fit:cover}
.darkBtn{border:0;background:#1e293b;color:#fff;padding:11px 16px;border-radius:24px;cursor:pointer}
.welcome{margin-top:20px;color:#fff;border-radius:18px;padding:32px;background:radial-gradient(circle at 88% 15%,rgba(255,255,255,.28) 0 70px,transparent 71px),radial-gradient(circle at 96% 90%,rgba(255,255,255,.18) 0 95px,transparent 96px),linear-gradient(135deg,#6366f1,#8b5cf6 55%,#c026d3)}
.welcome h1{margin:0 0 8px;font-size:30px}
.welcome p{margin:0;opacity:.92}
.stats{display:grid;grid-template-columns:repeat(4,1fr);gap:18px;margin-top:20px}
.stat{background:#fff;border-radius:16px;padding:22px;border-top:5px solid #6366f1;transition:.2s;cursor:pointer}
.stat:nth-child(2){border-top-color:#f59e0b}
.stat:nth-child(3){border-top-color:#22c55e}
.stat:nth-child(4){border-top-color:#ec4899}
.stat:hover{transform:translateY(-5px)}
.stat h2{margin:0;font-size:30px;color:#1e293b}
.stat p{margin:5px 0 0;color:#64748b}
.cols{display:grid;grid-template-columns:2fr 1fr;gap:18px;margin-top:20px}
.panel{background:#fff;border-radius:16px;padding:22px}
.panel h3{margin:0 0 14px;color:#1e293b}
.meeting{display:flex;justify-content:space-between;align-items:center;padding:12px 0;border-bottom:1px solid #f1f5f9;gap:10px}
.meeting b{color:#1e293b}
.meeting small{color:#64748b;display:block;margin-top:3px}
.status{display:inline-block;font-size:11px;font-weight:700;padding:3px 10px;border-radius:12px;margin-left:8px;vertical-align:middle}
.status.pending{background:#fef3c7;color:#92400e}
.status.completed{background:#dcfce7;color:#166534}
.status.today{background:#dbeafe;color:#1d4ed8}
.join{background:linear-gradient(135deg,#6366f1,#a855f7);color:#fff;border:0;padding:9px 20px;border-radius:9px;cursor:pointer;flex-shrink:0}
.activity{padding:10px 0 10px 14px;border-bottom:1px solid #f1f5f9;border-left:3px solid #6366f1;color:#334155;font-size:14px;margin-bottom:6px}
.activity small{color:#94a3b8;display:block;margin-top:2px}
.quick{display:grid;grid-template-columns:repeat(4,1fr);gap:18px;margin-top:20px}
.quick button{border:0;border-radius:16px;padding:24px 10px;font-size:16px;font-weight:600;cursor:pointer;color:#fff;transition:.2s}
.quick button:nth-child(1){background:linear-gradient(135deg,#6366f1,#818cf8)}
.quick button:nth-child(2){background:linear-gradient(135deg,#0ea5e9,#38bdf8)}
.quick button:nth-child(3){background:linear-gradient(135deg,#f59e0b,#fbbf24)}
.quick button:nth-child(4){background:linear-gradient(135deg,#22c55e,#4ade80)}
.quick button:hover{transform:translateY(-5px)}
body.dark{background:#0f172a}
body.dark .topbar h2,body.dark .stat h2,body.dark .panel h3,body.dark .meeting b{color:#f1f5f9}
body.dark .stat,body.dark .panel,body.dark .profile{background:#1e293b;color:#f1f5f9}
body.dark .search{background:#1e293b;color:#fff;border-color:#334155}
body.dark .activity{color:#e2e8f0;border-bottom-color:#334155}
@media(max-width:800px){
  .sidebar{display:none}
  .stats{grid-template-columns:1fr 1fr}
  .cols{grid-template-columns:1fr}
  .quick{grid-template-columns:1fr 1fr}
  .search{display:none}
}
</style></head><body>
<div class="sidebar">
  <div class="logo">AI Meeting</div>
  <div class="menu">
    <a class="active">Dashboard</a>
    <a onclick="location.href='/schedule'">Schedule Meeting</a>
    <a onclick="location.href='/all-meetings'">All Meetings</a>
    <a onclick="location.href='/all-meetings?filter=pending'">Pending Meetings</a>
    <a onclick="location.href='/all-meetings?filter=completed'">Completed Meetings</a>
    <a onclick="location.href='/calendar'">Calendar</a>
    <a onclick="location.href='/group-chat'">Group Chat</a>
    <a onclick="location.href='/chats'">Chats<span class="badge" id="badge"></span></a>
    <a onclick="location.href='/participants'">Participants</a>
    <a onclick="location.href='/ai-summary'">AI Summary</a>
    <a onclick="location.href='/settings'">Settings</a>
    <a onclick="localStorage.clear();location.href='/'">Logout</a>
  </div>
</div>
<div class="main">
  <div class="topbar">
    <h2>Dashboard</h2>
    <input class="search" id="search" placeholder="Search meetings..." oninput="renderMeetings()">
    <button class="darkBtn" onclick="toggleDark()">Dark Mode</button>
    <div class="profile">
      <div class="avatar" id="avatar">?</div>
      <span id="profileName"></span>
    </div>
  </div>
  <div class="welcome">
    <h1 id="welcome"></h1>
    <p>Manage your meetings, chat with participants and get AI summaries.</p>
  </div>
  <div class="stats">
    <div class="stat" onclick="location.href='/all-meetings'"><h2 id="totalMeetings">0</h2><p>Total Meetings</p></div>
    <div class="stat" onclick="location.href='/all-meetings?filter=pending'"><h2 id="pendingCount">0</h2><p>Pending Meetings</p></div>
    <div class="stat" onclick="location.href='/all-meetings?filter=completed'"><h2 id="completedCount">0</h2><p>Completed Meetings</p></div>
    <div class="stat" onclick="location.href='/ai-summary'"><h2 id="summaryCount">0</h2><p>AI Summaries</p></div>
  </div>
  <div class="cols">
    <div class="panel">
      <h3>Pending Meetings</h3>
      <div id="meetingList">Loading...</div>
    </div>
    <div class="panel">
      <h3>Completed Meetings</h3>
      <div id="completedList">Loading...</div>
    </div>
  </div>
  <div class="quick">
    <button onclick="location.href='/schedule'">Create Meeting</button>
    <button onclick="location.href='/all-meetings'">Join Meeting</button>
    <button onclick="location.href='/calendar'">Calendar</button>
    <button onclick="location.href='/chats'">Chat</button>
  </div>
</div>
<script>
const name = localStorage.getItem("name") || "";
const email = localStorage.getItem("email");
if(!email) location.href = "/";
if(localStorage.getItem("dark") === "1") document.body.classList.add("dark");
function toggleDark(){
  document.body.classList.toggle("dark");
  localStorage.setItem("dark", document.body.classList.contains("dark") ? "1" : "0");
}
document.getElementById("welcome").innerText = "Welcome, " + name;
document.getElementById("profileName").innerText = name;
document.getElementById("avatar").innerText = name.charAt(0).toUpperCase();
fetch("/me?me=" + encodeURIComponent(email)).then(r => r.json()).then(d => {
  if(d.photo) document.getElementById("avatar").innerHTML = "<img src='" + d.photo + "'>";
});
function ping(){
  fetch("/ping", { method:"POST", headers:{"Content-Type":"application/json"},
    body:JSON.stringify({ email }) });
  fetch("/unread?me=" + encodeURIComponent(email)).then(r => r.json()).then(d => {
    const b = document.getElementById("badge");
    b.innerText = d.count;
    b.style.display = d.count ? "inline-block" : "none";
  });
}
ping(); setInterval(ping, 5000);
fetch("/summaries?me=" + encodeURIComponent(email))
  .then(r => r.json())
  .then(d => document.getElementById("summaryCount").innerText = d.summaries.length);
let allMeetings = [];
function meetingTime(m){
  return Date.parse((m.date || "") + "T" + (m.time || "00:00") + ":00");
}
function isCompleted(m){
  const t = meetingTime(m);
  return !isNaN(t) && t < Date.now();
}
function isToday(m){
  return m.date === new Date().toLocaleDateString("en-CA");
}
function statusBadge(m){
  if(isCompleted(m)) return "<span class='status completed'>Completed</span>";
  if(isToday(m)) return "<span class='status today'>Today</span>";
  return "<span class='status pending'>Pending</span>";
}
function meetingRow(m, showJoin){
  const div = document.createElement("div");
  div.className = "meeting";
  div.innerHTML = "<div><b></b>" + statusBadge(m) +
    "<small>" + m.date + " at " + m.time + "</small></div>" +
    (showJoin ? "<button class='join'>Join</button>" : "");
  div.querySelector("b").innerText = m.title;
  if(showJoin) div.querySelector("button").onclick = () =>
    location.href = "/join?id=" + m.id + "&title=" + encodeURIComponent(m.title);
  return div;
}
function renderMeetings(){
  const q = document.getElementById("search").value.toLowerCase();
  const match = m =>
    (m.title + " " + (m.department || "") + " " + (m.full_name || "")).toLowerCase().includes(q);
  const pending = allMeetings.filter(m => !isCompleted(m) && match(m));
  const completed = allMeetings.filter(m => isCompleted(m) && match(m)).reverse();
  const box = document.getElementById("meetingList");
  box.innerHTML = "";
  if(!pending.length){
    box.innerHTML = "<div class='meeting'><div><b>No pending meetings</b><small>Create your first meeting</small></div><button class='join' onclick=\\"location.href='/schedule'\\">Create</button></div>";
  } else {
    pending.slice(0,5).forEach(m => box.appendChild(meetingRow(m, true)));
  }
  const cbox = document.getElementById("completedList");
  cbox.innerHTML = "";
  if(!completed.length){
    cbox.innerHTML = "<div class='meeting'><div><b>No completed meetings yet</b><small>Samay jato rese etle ahi avse</small></div></div>";
  } else {
    completed.slice(0,5).forEach(m => cbox.appendChild(meetingRow(m, false)));
  }
}
fetch("/meetings").then(r => r.json()).then(d => {
  allMeetings = d.meetings;
  document.getElementById("totalMeetings").innerText = d.meetings.length;
  document.getElementById("pendingCount").innerText =
    d.meetings.filter(m => !isCompleted(m)).length;
  document.getElementById("completedCount").innerText =
    d.meetings.filter(m => isCompleted(m)).length;
  renderMeetings();
});
</script></body></html>`));

app.get("/schedule", (req, res) => res.send(`<!DOCTYPE html>
<html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Schedule Meeting</title>
<style>
body{margin:0;font-family:'Segoe UI',Arial;background:linear-gradient(135deg,#eef2ff,#fdf4ff);display:flex;justify-content:center;padding:24px 0}
.box{background:#fff;padding:30px;border-radius:18px;width:92%;max-width:460px}
h2{margin:0 0 6px;color:#1e293b}
p{color:#64748b;margin:0 0 10px}
label{display:block;font-size:14px;font-weight:600;color:#334155;margin:14px 0 6px}
input,select{width:100%;padding:13px;border:1px solid #e2e8f0;border-radius:10px;box-sizing:border-box;font-size:15px;background:#fff}
button{width:100%;padding:14px;margin-top:22px;border:0;border-radius:10px;background:linear-gradient(135deg,#6366f1,#a855f7);color:#fff;font-size:16px;font-weight:600;cursor:pointer}
.loc{background:#eef2ff;color:#4f46e5;margin-top:8px;padding:11px}
.back{background:#f1f5f9;color:#334155;margin-top:10px}
#msg{color:#16a34a;text-align:center;min-height:20px;margin-top:12px}
</style></head><body>
<div class="box">
<h2 id="heading">Schedule Meeting</h2>
<p>Fill the details and save your meeting.</p>
<label>Full Name</label><input id="fullName" placeholder="Enter your full name">
<label>Project Title</label><input id="title" placeholder="Example: Project Discussion">
<label>Date</label><input id="date" type="date">
<label>Time</label><input id="time" type="time">
<label>Gender</label>
<select id="gender"><option value="">Select Gender</option><option>Male</option><option>Female</option><option>Other</option></select>
<label>Username</label><input id="username" placeholder="Enter username">
<label>Password</label><input id="password" type="password" placeholder="Enter password">
<label>Confirm Password</label><input id="confirmPassword" type="password" placeholder="Enter password again">
<label>Department</label>
<select id="department"><option value="">Select Department</option><option>IT</option><option>HR</option><option>Sales</option><option>Marketing</option><option>Finance</option><option>Other</option></select>
<label>Location</label>
<input id="location" placeholder="Your current location">
<button class="loc" onclick="getLocation()">Use My Current Location</button>
<button id="saveBtn" onclick="save()">Schedule Meeting</button>
<button class="back" onclick="location.href='/dashboard'">Back to Dashboard</button>
<p id="msg"></p>
</div>
<script>
if(!localStorage.getItem("email")) location.href = "/";
document.getElementById("fullName").value = localStorage.getItem("name") || "";
const v = id => document.getElementById(id).value.trim();
const editId = new URLSearchParams(location.search).get("id");
if(editId){
  document.getElementById("heading").innerText = "Edit Meeting";
  document.getElementById("saveBtn").innerText = "Update Meeting";
  document.getElementById("password").placeholder = "Leave blank to keep old password";
  fetch("/meetings").then(r => r.json()).then(d => {
    const m = d.meetings.find(x => String(x.id) === editId);
    if(!m) return;
    document.getElementById("fullName").value = m.full_name || "";
    document.getElementById("title").value = m.title || "";
    document.getElementById("date").value = m.date || "";
    document.getElementById("time").value = m.time || "";
    document.getElementById("gender").value = m.gender || "";
    document.getElementById("username").value = m.username || "";
    document.getElementById("department").value = m.department || "";
    document.getElementById("location").value = m.location || "";
  });
}
function getLocation(){
  const msg = document.getElementById("msg");
  msg.innerText = "Finding your location...";
  if(!navigator.geolocation){ msg.innerText = "Location is not supported in this browser"; return; }
  navigator.geolocation.getCurrentPosition(async pos => {
    const lat = pos.coords.latitude, lon = pos.coords.longitude;
    try{
      const r = await fetch("https://nominatim.openstreetmap.org/reverse?format=json&lat=" + lat + "&lon=" + lon);
      const d = await r.json();
      document.getElementById("location").value = d.display_name || (lat + ", " + lon);
    }catch(e){ document.getElementById("location").value = lat + ", " + lon; }
    msg.innerText = "Location added";
  }, () => { msg.innerText = "Please allow location permission"; });
}
async function save(){
  const r = await fetch(editId ? "/update-meeting" : "/create-meeting", {
    method:"POST", headers:{"Content-Type":"application/json"},
    body:JSON.stringify({
      id:editId, fullName:v("fullName"), title:v("title"), date:v("date"), time:v("time"),
      gender:v("gender"), username:v("username"), password:v("password"),
      confirmPassword:v("confirmPassword"), department:v("department"),
      location:v("location"), host:localStorage.getItem("email")
    })
  });
  const d = await r.json();
  document.getElementById("msg").innerText = d.msg;
  if(d.ok) setTimeout(() => location.href = "/dashboard", 900);
}
</script></body></html>`));

app.get("/all-meetings", (req, res) => res.send(`<!DOCTYPE html>
<html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<title>All Meetings</title>
<style>
body{margin:0;font-family:'Segoe UI',Arial;background:linear-gradient(135deg,#eef2ff,#fdf4ff);display:flex;justify-content:center}
.wrap{width:94%;max-width:680px;margin:26px 0}
h2{color:#1e293b}
.chips{display:flex;gap:8px;flex-wrap:wrap;margin:14px 0}
.chip{border:1px solid #e2e8f0;background:#fff;border-radius:20px;padding:9px 18px;font-size:14px;cursor:pointer;color:#475569;font-weight:600}
.chip.active{background:linear-gradient(135deg,#6366f1,#a855f7);color:#fff;border-color:transparent}
.card{background:#fff;border-radius:14px;padding:18px;margin:12px 0;display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap}
.card small{color:#64748b;display:block;margin-top:4px}
.status{display:inline-block;font-size:11px;font-weight:700;padding:3px 10px;border-radius:12px;margin-left:8px;vertical-align:middle}
.status.pending{background:#fef3c7;color:#92400e}
.status.completed{background:#dcfce7;color:#166534}
.status.today{background:#dbeafe;color:#1d4ed8}
.join{background:linear-gradient(135deg,#6366f1,#a855f7);color:#fff;border:0;padding:9px 14px;border-radius:9px;cursor:pointer}
.edit{background:#fef3c7;color:#92400e;border:0;padding:9px 14px;border-radius:9px;cursor:pointer}
.del{background:#fee2e2;color:#dc2626;border:0;padding:9px 14px;border-radius:9px;cursor:pointer}
.back{background:linear-gradient(135deg,#6366f1,#a855f7);color:#fff;border:0;padding:12px 22px;border-radius:10px;cursor:pointer}
.btns{display:flex;gap:8px;flex-shrink:0}
</style></head><body>
<div class="wrap">
<button class="back" onclick="location.href='/dashboard'">Back to Dashboard</button>
<h2 id="heading">All Meetings</h2>
<div class="chips">
  <button class="chip" id="chip-all" onclick="setFilter('all')">All</button>
  <button class="chip" id="chip-pending" onclick="setFilter('pending')">Pending</button>
  <button class="chip" id="chip-completed" onclick="setFilter('completed')">Completed</button>
  <button class="chip" id="chip-today" onclick="setFilter('today')">Aaj ni</button>
</div>
<div id="list">Loading...</div>
</div>
<script>
if(!localStorage.getItem("email")) location.href = "/";
let allMeetings = [];
let filter = new URLSearchParams(location.search).get("filter") || "all";
function meetingTime(m){
  return Date.parse((m.date || "") + "T" + (m.time || "00:00") + ":00");
}
function isCompleted(m){
  const t = meetingTime(m);
  return !isNaN(t) && t < Date.now();
}
function isToday(m){
  return m.date === new Date().toLocaleDateString("en-CA");
}
function statusBadge(m){
  if(isCompleted(m)) return "<span class='status completed'>Completed</span>";
  if(isToday(m)) return "<span class='status today'>Today</span>";
  return "<span class='status pending'>Pending</span>";
}
function setFilter(f){
  filter = f;
  render();
}
function render(){
  ["all","pending","completed","today"].forEach(f =>
    document.getElementById("chip-" + f).classList.toggle("active", f === filter));
  document.getElementById("heading").innerText =
    filter === "pending" ? "Pending Meetings" :
    filter === "completed" ? "Completed Meetings" :
    filter === "today" ? "Aaj ni Meetings" : "All Meetings";
  let list = allMeetings;
  if(filter === "pending") list = list.filter(m => !isCompleted(m));
  if(filter === "completed") list = list.filter(m => isCompleted(m)).reverse();
  if(filter === "today") list = list.filter(m => isToday(m));
  const box = document.getElementById("list");
  if(!list.length){
    box.innerHTML = "<p>Ahi koi meeting nathi.</p>";
    return;
  }
  box.innerHTML = "";
  list.forEach(m => {
    const div = document.createElement("div");
    div.className = "card";
    div.innerHTML = "<div><b></b>" + statusBadge(m) +
      "<small>" + m.date + " at " + m.time + "</small><small class='extra'></small></div>" +
      "<div class='btns'><button class='join'>Join</button><button class='edit'>Edit</button><button class='del'>Delete</button></div>";
    div.querySelector("b").innerText = m.title;
    div.querySelector(".extra").innerText =
      [m.full_name, m.department, m.location].filter(Boolean).join(" | ");
    div.querySelector(".join").onclick = () =>
      location.href = "/join?id=" + m.id + "&title=" + encodeURIComponent(m.title);
    div.querySelector(".edit").onclick = () => location.href = "/schedule?id=" + m.id;
    div.querySelector(".del").onclick = async () => {
      await fetch("/delete-meeting", {
        method:"POST", headers:{"Content-Type":"application/json"},
        body:JSON.stringify({ id:m.id })
      });
      load();
    };
    box.appendChild(div);
  });
}
async function load(){
  const r = await fetch("/meetings");
  const d = await r.json();
  allMeetings = d.meetings;
  render();
}
load();
</script></body></html>`));

app.get("/calendar", (req, res) => res.send(`<!DOCTYPE html>
<html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Calendar</title>
<style>
body{margin:0;font-family:'Segoe UI',Arial;background:linear-gradient(135deg,#eef2ff,#fdf4ff);display:flex;justify-content:center}
.wrap{width:94%;max-width:680px;margin:26px 0}
h2{color:#1e293b}
.back{background:linear-gradient(135deg,#6366f1,#a855f7);color:#fff;border:0;padding:12px 22px;border-radius:10px;cursor:pointer}
.grid{display:grid;grid-template-columns:repeat(7,1fr);gap:8px;margin-top:16px}
.day{background:#fff;border-radius:12px;padding:14px 6px;text-align:center;color:#334155;min-height:52px}
.day.head{background:#312e81;color:#fff;font-weight:600;min-height:auto}
.day.has{background:linear-gradient(135deg,#6366f1,#a855f7);color:#fff;font-weight:700}
.day.done{background:#dcfce7;color:#166534;font-weight:700}
.day small{display:block;font-size:10px;margin-top:4px}
.card{background:#fff;border-radius:14px;padding:16px 18px;margin:12px 0}
.card small{color:#64748b;display:block;margin-top:4px}
.status{display:inline-block;font-size:11px;font-weight:700;padding:3px 10px;border-radius:12px;margin-left:8px}
.status.pending{background:#fef3c7;color:#92400e}
.status.completed{background:#dcfce7;color:#166534}
</style></head><body>
<div class="wrap">
<button class="back" onclick="location.href='/dashboard'">Back to Dashboard</button>
<h2 id="month"></h2>
<div class="grid" id="grid"></div>
<h2>Meetings This Month</h2>
<div id="list">Loading...</div>
</div>
<script>
if(!localStorage.getItem("email")) location.href = "/";
function isCompleted(m){
  const t = Date.parse((m.date || "") + "T" + (m.time || "00:00") + ":00");
  return !isNaN(t) && t < Date.now();
}
fetch("/meetings").then(r => r.json()).then(d => {
  const now = new Date();
  const y = now.getFullYear(), mo = now.getMonth();
  document.getElementById("month").innerText =
    now.toLocaleString("en", { month:"long", year:"numeric" });
  const byDate = {};
  d.meetings.forEach(m => { (byDate[m.date] = byDate[m.date] || []).push(m); });
  const grid = document.getElementById("grid");
  ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"].forEach(x => {
    grid.innerHTML += "<div class='day head'>" + x + "</div>";
  });
  const first = new Date(y, mo, 1).getDay();
  const days = new Date(y, mo + 1, 0).getDate();
  for(let i = 0; i < first; i++) grid.innerHTML += "<div></div>";
  for(let day = 1; day <= days; day++){
    const key = y + "-" + String(mo + 1).padStart(2, "0") + "-" + String(day).padStart(2, "0");
    const has = byDate[key];
    const allDone = has && has.every(m => isCompleted(m));
    grid.innerHTML += "<div class='day" + (has ? (allDone ? " done" : " has") : "") + "'>" + day +
      (has ? "<small>" + has.length + " meeting</small>" : "") + "</div>";
  }
  const prefix = y + "-" + String(mo + 1).padStart(2, "0");
  const list = d.meetings.filter(m => m.date && m.date.startsWith(prefix));
  const box = document.getElementById("list");
  if(!list.length){ box.innerHTML = "<p>No meetings this month.</p>"; return; }
  box.innerHTML = "";
  list.forEach(m => {
    const div = document.createElement("div");
    div.className = "card";
    div.innerHTML = "<b></b><span class='status " +
      (isCompleted(m) ? "completed'>Completed" : "pending'>Pending") +
      "</span><small>" + m.date + " at " + m.time + "</small>";
    div.querySelector("b").innerText = m.title;
    box.appendChild(div);
  });
});
</script></body></html>`));

app.get("/join", (req, res) => res.send(`<!DOCTYPE html>
<html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Join Meeting</title>
<style>
body{margin:0;font-family:'Segoe UI',Arial;background:#0f172a}
.head{display:flex;justify-content:space-between;align-items:center;padding:12px 18px;color:#fff;gap:10px}
.head button{background:#dc2626;color:#fff;border:0;padding:10px 20px;border-radius:9px;cursor:pointer;font-weight:600;flex-shrink:0}
#aiStatus{font-size:13px;color:#a5b4fc}
iframe{width:100%;height:calc(100vh - 58px);border:0;display:block}
</style></head><body>
<div class="head">
  <div><b id="title">Meeting</b><div id="aiStatus">AI sambhalse, summary automatic banse</div></div>
  <button id="leaveBtn" onclick="leave()">Leave Meeting</button>
</div>
<iframe id="video" allow="camera; microphone; fullscreen; display-capture; autoplay"></iframe>
<script>
const me = localStorage.getItem("email");
if(!me) location.href = "/";
const q = new URLSearchParams(location.search);
const meetingTitle = q.get("title") || "Meeting";
document.getElementById("title").innerText = meetingTitle;
const room = "AIMeetingAssistantRoom" + (q.get("id") || "1");
const name = encodeURIComponent(localStorage.getItem("name") || "Guest");
document.getElementById("video").src =
  "https://meet.jit.si/" + room + "#userInfo.displayName=%22" + name + "%22";

let transcript = "";
let leaving = false;
let recognition = null;
const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
if(SpeechRecognition){
  recognition = new SpeechRecognition();
  recognition.lang = "gu-IN";
  recognition.continuous = true;
  recognition.interimResults = false;
  recognition.onresult = e => {
    for(let i = e.resultIndex; i < e.results.length; i++){
      if(e.results[i].isFinal) transcript += e.results[i][0].transcript + ". ";
    }
    document.getElementById("aiStatus").innerText =
      "AI sambhali rahyu che... " + transcript.length + " akshar lakhyu";
  };
  recognition.onend = () => { if(!leaving){ try{ recognition.start(); }catch(e){} } };
  recognition.onerror = () => {};
  try{ recognition.start(); }catch(e){}
} else {
  document.getElementById("aiStatus").innerText =
    "Aa browser ma AI sambhalvanu nahi chale, Chrome vapro";
}
async function leave(){
  leaving = true;
  if(recognition){ try{ recognition.stop(); }catch(e){} }
  const btn = document.getElementById("leaveBtn");
  btn.innerText = "Summary banavi rahyu che...";
  btn.disabled = true;
  let notes = transcript.trim();
  if(notes.length < 30){
    notes = "Meeting " + meetingTitle + " puri thai. " +
      "Aa meeting ma " + (localStorage.getItem("name") || "participant") + " hajir hata. " +
      "Meeting ma kai khaas bolvanu nondhayu nahi, etle aa khali meeting ni mahiti che.";
  }
  try{
    await fetch("/summarize", {
      method:"POST", headers:{"Content-Type":"application/json"},
      body:JSON.stringify({ email:me, title:meetingTitle, notes })
    });
  }catch(e){}
  location.href = "/ai-summary";
}
</script></body></html>`));

app.get("/participants", (req, res) => res.send(`<!DOCTYPE html>
<html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Participants</title>
<style>
body{margin:0;font-family:'Segoe UI',Arial;background:linear-gradient(135deg,#eef2ff,#fdf4ff);display:flex;justify-content:center}
.wrap{width:94%;max-width:640px;margin:26px 0}
h2{color:#1e293b}
.card{background:#fff;border-radius:14px;padding:16px 18px;margin:12px 0;display:flex;align-items:center;gap:14px;flex-wrap:wrap}
.avatar{width:50px;height:50px;border-radius:50%;background:linear-gradient(135deg,#6366f1,#a855f7);color:#fff;display:flex;align-items:center;justify-content:center;font-size:21px;font-weight:bold;flex-shrink:0;overflow:hidden}
.avatar img{width:100%;height:100%;object-fit:cover}
.card small{color:#64748b;display:block;margin-top:3px}
.dot{width:10px;height:10px;border-radius:50%;background:#cbd5e1;display:inline-block}
.dot.on{background:#22c55e}
.chat{margin-left:auto;background:linear-gradient(135deg,#22c55e,#4ade80);color:#fff;border:0;padding:9px 18px;border-radius:9px;cursor:pointer}
.delUser{background:#fee2e2;color:#dc2626;border:0;padding:9px 18px;border-radius:9px;cursor:pointer}
.back{background:linear-gradient(135deg,#6366f1,#a855f7);color:#fff;border:0;padding:12px 22px;border-radius:10px;cursor:pointer}
</style></head><body>
<div class="wrap">
<button class="back" onclick="location.href='/dashboard'">Back to Dashboard</button>
<h2>Participants</h2>
<div id="list">Loading...</div>
</div>
<script>
const me = localStorage.getItem("email");
if(!me) location.href = "/";
const online = u => u.last_seen_ms && (Date.now() - u.last_seen_ms) < 12000;
fetch("/users?me=" + encodeURIComponent(me)).then(r => r.json()).then(d => {
  const box = document.getElementById("list");
  box.innerHTML = "";
  const meCard = document.createElement("div");
  meCard.className = "card";
  meCard.innerHTML = "<div class='avatar'>" + (localStorage.getItem("name") || "?").charAt(0).toUpperCase() + "</div><div><b></b><small>" + me + " (You)</small><small><span class='dot on'></span> Online</small></div>";
  meCard.querySelector("b").innerText = localStorage.getItem("name") || "";
  box.appendChild(meCard);
  fetch("/me?me=" + encodeURIComponent(me)).then(r => r.json()).then(x => {
    if(x.photo) meCard.querySelector(".avatar").innerHTML = "<img src='" + x.photo + "'>";
  });
  d.users.forEach(u => {
    const div = document.createElement("div");
    div.className = "card";
    div.innerHTML = "<div class='avatar'>" +
      (u.photo ? "<img src='" + u.photo + "'>" : (u.saved_name || u.name).charAt(0).toUpperCase()) +
      "</div><div><b></b><small>" + u.email + "</small><small><span class='dot" +
      (online(u) ? " on" : "") + "'></span> " + (online(u) ? "Online" : "Offline") +
      "</small></div><button class='chat'>Chat</button><button class='delUser'>Delete</button>";
    div.querySelector("b").innerText = u.saved_name || u.name;
    div.querySelector(".chat").onclick = () => location.href = "/chats";
    div.querySelector(".delUser").onclick = async () => {
      if(!confirm(u.email + " valu account delete kari dau? Pachhu nahi ave.")) return;
      await fetch("/delete-user", {
        method:"POST", headers:{"Content-Type":"application/json"},
        body:JSON.stringify({ email:u.email })
      });
      location.reload();
    };
    box.appendChild(div);
  });
});
</script></body></html>`));

app.get("/ai-summary", (req, res) => res.send(`<!DOCTYPE html>
<html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<title>AI Summary</title>
<style>
body{margin:0;font-family:'Segoe UI',Arial;background:linear-gradient(135deg,#eef2ff,#fdf4ff);display:flex;justify-content:center;padding:24px 0}
.wrap{width:94%;max-width:680px}
.box{background:#fff;padding:28px;border-radius:18px}
h2{margin:0 0 6px;color:#1e293b}
p{color:#64748b}
label{display:block;font-size:14px;font-weight:600;color:#334155;margin:14px 0 6px}
input,textarea{width:100%;padding:13px;border:1px solid #e2e8f0;border-radius:10px;box-sizing:border-box;font-size:15px;font-family:inherit}
textarea{min-height:170px;resize:vertical}
button{width:100%;padding:14px;margin-top:18px;border:0;border-radius:10px;background:linear-gradient(135deg,#6366f1,#a855f7);color:#fff;font-size:16px;font-weight:600;cursor:pointer}
.back{width:auto;padding:12px 22px;margin:0 0 16px}
#result{display:none;background:#eef2ff;border-radius:12px;padding:18px;margin-top:18px;white-space:pre-line;color:#1e293b;line-height:1.6}
#msg{color:#dc2626;text-align:center}
.card{background:#fff;border-radius:14px;padding:18px;margin:12px 0}
.card div{white-space:pre-line;color:#334155;margin-top:8px;line-height:1.6}
.del{width:auto;padding:8px 16px;margin-top:12px;background:#fee2e2;color:#dc2626;font-size:14px}
</style></head><body>
<div class="wrap">
<button class="back" onclick="location.href='/dashboard'">Back to Dashboard</button>
<div class="box">
<h2>AI Summary</h2>
<p>Meeting puri thaya pachhi summary automatic ahi avi jase. Joie to jaate pan notes lakhi ne banavi shako.</p>
<label>Meeting Title</label>
<input id="title" placeholder="Example: Project Discussion">
<label>Meeting Notes</label>
<textarea id="notes" placeholder="Write or paste the full meeting notes here..."></textarea>
<button onclick="generate()">Generate Summary</button>
<p id="msg"></p>
<div id="result"></div>
</div>
<h2 style="margin-top:26px">Saved Summaries</h2>
<div id="list">Loading...</div>
</div>
<script>
const me = localStorage.getItem("email");
if(!me) location.href = "/";
async function generate(){
  const r = await fetch("/summarize", {
    method:"POST", headers:{"Content-Type":"application/json"},
    body:JSON.stringify({
      email:me,
      title:document.getElementById("title").value.trim(),
      notes:document.getElementById("notes").value.trim()
    })
  });
  const d = await r.json();
  if(!d.ok){ document.getElementById("msg").innerText = d.msg; return; }
  document.getElementById("msg").innerText = "";
  const box = document.getElementById("result");
  box.style.display = "block";
  box.innerText = d.summary;
  load();
}
async function load(){
  const r = await fetch("/summaries?me=" + encodeURIComponent(me));
  const d = await r.json();
  const box = document.getElementById("list");
  if(!d.summaries.length){ box.innerHTML = "<p>No summaries yet.</p>"; return; }
  box.innerHTML = "";
  d.summaries.forEach(s => {
    const div = document.createElement("div");
    div.className = "card";
    div.innerHTML = "<b></b><div></div><button class='del'>Delete</button>";
    div.querySelector("b").innerText = s.title;
    div.querySelector("div").innerText = s.summary;
    div.querySelector("button").onclick = async () => {
      await fetch("/delete-summary", {
        method:"POST", headers:{"Content-Type":"application/json"},
        body:JSON.stringify({ id:s.id, email:me })
      });
      load();
    };
    box.appendChild(div);
  });
}
load();
</script></body></html>`));

app.get("/settings", (req, res) => res.send(`<!DOCTYPE html>
<html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Settings</title>
<style>
body{margin:0;font-family:'Segoe UI',Arial;background:linear-gradient(135deg,#eef2ff,#fdf4ff);display:flex;justify-content:center;padding:24px 0}
.box{background:#fff;padding:30px;border-radius:18px;width:92%;max-width:460px}
h2{margin:0 0 6px;color:#1e293b}
h3{color:#1e293b;margin:26px 0 0}
p{color:#64748b}
label{display:block;font-size:14px;font-weight:600;color:#334155;margin:14px 0 6px}
input{width:100%;padding:13px;border:1px solid #e2e8f0;border-radius:10px;box-sizing:border-box;font-size:15px}
input:disabled{background:#f8fafc;color:#64748b}
button{width:100%;padding:14px;margin-top:18px;border:0;border-radius:10px;background:linear-gradient(135deg,#6366f1,#a855f7);color:#fff;font-size:16px;font-weight:600;cursor:pointer}
.back{background:#f1f5f9;color:#334155}
#msg{color:#16a34a;text-align:center;min-height:20px}
#preview{width:90px;height:90px;border-radius:50%;object-fit:cover;display:none;margin:8px auto}
</style></head><body>
<div class="box">
<h2>Settings</h2>
<p>Update your profile and password.</p>
<img id="preview">
<label>Profile Photo</label>
<input id="photo" type="file" accept="image/*">
<button onclick="savePhoto()">Save Photo</button>
<label>Full Name</label>
<input id="name">
<label>Email</label>
<input id="email" disabled>
<button onclick="saveName()">Save Name</button>
<h3>Privacy</h3>
<button id="privacyBtn" onclick="togglePrivacy()">Hide Last Seen</button>
<h3>Change Password</h3>
<label>Current Password</label>
<input id="currentPassword" type="password" placeholder="Enter current password">
<label>New Password</label>
<input id="newPassword" type="password" placeholder="Enter new password">
<button onclick="savePassword()">Change Password</button>
<button class="back" onclick="location.href='/dashboard'">Back to Dashboard</button>
<p id="msg"></p>
</div>
<script>
const me = localStorage.getItem("email");
if(!me) location.href = "/";
document.getElementById("name").value = localStorage.getItem("name") || "";
document.getElementById("email").value = me;
fetch("/me?me=" + encodeURIComponent(me)).then(r => r.json()).then(d => {
  if(d.photo){
    const img = document.getElementById("preview");
    img.src = d.photo; img.style.display = "block";
  }
  document.getElementById("privacyBtn").innerText =
    d.hideLastSeen ? "Show Last Seen" : "Hide Last Seen";
});
const say = t => document.getElementById("msg").innerText = t;
async function post(url, data){
  const r = await fetch(url, {
    method:"POST", headers:{"Content-Type":"application/json"},
    body:JSON.stringify(data)
  });
  return r.json();
}
async function togglePrivacy(){
  const d = await post("/toggle-privacy", { email:me });
  say(d.msg);
  document.getElementById("privacyBtn").innerText =
    d.hideLastSeen ? "Show Last Seen" : "Hide Last Seen";
}
function savePhoto(){
  const file = document.getElementById("photo").files[0];
  if(!file){ say("Please select a photo"); return; }
  const reader = new FileReader();
  reader.onload = async () => {
    const d = await post("/upload-photo", { email:me, photo:reader.result });
    say(d.msg);
    if(d.ok){
      const img = document.getElementById("preview");
      img.src = reader.result; img.style.display = "block";
    }
  };
  reader.readAsDataURL(file);
}
async function saveName(){
  const d = await post("/update-name", {
    email:me, name:document.getElementById("name").value.trim()
  });
  say(d.msg);
  if(d.ok) localStorage.setItem("name", d.name);
}
async function savePassword(){
  const d = await post("/change-password", {
    email:me,
    currentPassword:document.getElementById("currentPassword").value,
    newPassword:document.getElementById("newPassword").value
  });
  say(d.msg);
}
</script></body></html>`));

app.get("/group-chat", (req, res) => res.send(`<!DOCTYPE html>
<html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Group Chat</title>
<style>
*{box-sizing:border-box}
body{margin:0;font-family:Arial;background:#ece5dd}
#chat{width:100%;max-width:none;background:#ece5dd;display:flex;flex-direction:column;height:100vh}
.head{background:#075e54;color:#fff;padding:14px 16px;display:flex;gap:12px;align-items:center}
.head button{background:none;border:0;color:#fff;font-size:22px;cursor:pointer}
#msgs{flex:1;overflow-y:auto;padding:14px 40px}
.bubble{max-width:60%;padding:8px 10px 5px;border-radius:8px;margin:5px 0;width:fit-content;font-size:15px;background:#fff}
.bubble img{max-width:220px;border-radius:8px;display:block}
.me{background:#dcf8c6;margin-left:auto}
.who{font-size:12px;font-weight:bold;color:#128c7e}
.meta{font-size:11px;color:#667781;text-align:right;margin-left:14px}
.delMsg{font-size:11px;color:#dc2626;cursor:pointer;margin-left:8px}
.poll{background:#fff;border-radius:10px;padding:14px;margin:8px 0;max-width:60%}
.poll button{display:block;width:100%;text-align:left;padding:11px;margin-top:8px;border:1px solid #ddd;border-radius:9px;background:#f8fafc;cursor:pointer;font-size:15px}
.poll button.mine{background:#d9fdd3;border-color:#00a884}
.poll button.delPoll{background:#fee2e2;color:#dc2626;text-align:center}
#pollForm{display:none;background:#fff;padding:14px}
#pollForm input{width:100%;padding:12px;border:1px solid #ddd;border-radius:9px;margin:5px 0;font-size:15px}
#pollForm button{width:100%;padding:12px;border:0;border-radius:9px;background:#00a884;color:#fff;cursor:pointer;margin-top:6px}
.row{display:flex;gap:6px;padding:8px;background:#f0f0f0;align-items:center}
.row input[type=text]{flex:1;padding:13px 14px;border:0;border-radius:24px;font-size:16px;outline:none;min-width:0}
.small{height:46px;padding:0 12px;border-radius:24px;background:#fff;border:0;cursor:pointer;flex-shrink:0}
.send{height:46px;padding:0 16px;border:0;border-radius:24px;background:#25d366;color:#fff;cursor:pointer}
#emojis{display:none;background:#fff;padding:10px;font-size:24px}
#emojis span{cursor:pointer;margin:4px}
@media(max-width:800px){#msgs{padding:14px}.bubble,.poll{max-width:82%}}
</style></head><body>
<div id="chat">
  <div class="head">
    <button onclick="location.href='/dashboard'">←</button>
    <div><div style="font-size:18px">Group Chat</div>
    <div style="font-size:12px;opacity:.85">All participants</div></div>
  </div>
  <div id="msgs"></div>
  <div id="emojis"></div>
  <div id="pollForm">
    <input id="pq" placeholder="Sawal likho, jaise Kal meeting kitne baje?">
    <input id="p1" placeholder="Pehla jawab, jaise 10 baje">
    <input id="p2" placeholder="Dusra jawab, jaise 4 baje">
    <button onclick="createPoll()">Poll Bhejo</button>
  </div>
  <div class="row">
    <button class="small" onclick="toggleEmoji()">Emoji</button>
    <button class="small" onclick="document.getElementById('photoFile').click()">Photo</button>
    <button class="small" id="micBtn" onclick="toggleVoice()">Mic</button>
    <button class="small" onclick="togglePoll()">Poll</button>
    <input id="photoFile" type="file" accept="image/*" style="display:none" onchange="sendPhoto()">
    <input id="text" type="text" placeholder="Message" onkeydown="if(event.key==='Enter')sendMsg()">
    <button class="send" onclick="sendMsg()">Send</button>
  </div>
</div>
<script>
const me = localStorage.getItem("email");
const myName = localStorage.getItem("name") || "";
if(!me) location.href = "/";
const fmt = t => new Date(t).toLocaleTimeString([], {hour:"numeric", minute:"2-digit"});
const emojiBox = document.getElementById("emojis");
"😀 😂 😍 👍 🙏 ❤️ 🔥 🎉 😢 😮 👏 💯".split(" ").forEach(e => {
  const s = document.createElement("span");
  s.innerText = e;
  s.onclick = () => document.getElementById("text").value += e;
  emojiBox.appendChild(s);
});
function toggleEmoji(){
  emojiBox.style.display = emojiBox.style.display === "block" ? "none" : "block";
}
function togglePoll(){
  const f = document.getElementById("pollForm");
  f.style.display = f.style.display === "block" ? "none" : "block";
}
async function createPoll(){
  const r = await fetch("/create-poll", {
    method:"POST", headers:{"Content-Type":"application/json"},
    body:JSON.stringify({
      question:document.getElementById("pq").value.trim(),
      option1:document.getElementById("p1").value.trim(),
      option2:document.getElementById("p2").value.trim(),
      createdBy:myName
    })
  });
  const d = await r.json();
  if(!d.ok){ alert(d.msg); return; }
  togglePoll();
  loadMsgs();
}
async function post(data){
  await fetch("/send-group-message", {
    method:"POST", headers:{"Content-Type":"application/json"},
    body:JSON.stringify({ sender:me, senderName:myName, ...data })
  });
  loadMsgs();
}
async function loadMsgs(){
  const r = await fetch("/group-messages");
  const d = await r.json();
  const box = document.getElementById("msgs");
  box.innerHTML = "";
  d.messages.forEach(m => {
    const div = document.createElement("div");
    div.className = "bubble" + (m.sender === me ? " me" : "");
    if(m.sender !== me){
      const who = document.createElement("div");
      who.className = "who"; who.innerText = m.sender_name;
      div.appendChild(who);
    }
    if(m.image){
      const img = document.createElement("img"); img.src = m.image;
      div.appendChild(img);
    }
    if(m.audio){
      const a = document.createElement("audio");
      a.controls = true; a.src = m.audio;
      div.appendChild(a);
    }
    const span = document.createElement("span");
    span.innerText = m.text || "";
    const meta = document.createElement("span");
    meta.className = "meta"; meta.innerText = fmt(m.created_at);
    div.appendChild(span); div.appendChild(meta);
    if(m.sender === me){
      const del = document.createElement("span");
      del.className = "delMsg";
      del.innerText = "Delete";
      del.onclick = async () => {
        await fetch("/delete-group-message", {
          method:"POST", headers:{"Content-Type":"application/json"},
          body:JSON.stringify({ id:m.id, me })
        });
        loadMsgs();
      };
      div.appendChild(del);
    }
    box.appendChild(div);
  });
  const pr = await fetch("/polls?me=" + encodeURIComponent(me));
  const pd = await pr.json();
  pd.polls.forEach(p => {
    const div = document.createElement("div");
    div.className = "poll";
    const q = document.createElement("b");
    q.innerText = "📊 " + p.question;
    div.appendChild(q);
    [[1, p.option1, p.votes1], [2, p.option2, p.votes2]].forEach(([choice, label, votes]) => {
      const btn = document.createElement("button");
      btn.innerText = label + "  (" + votes + " vote)";
      if(p.my_choice === choice) btn.className = "mine";
      btn.onclick = async () => {
        await fetch("/vote", {
          method:"POST", headers:{"Content-Type":"application/json"},
          body:JSON.stringify({ pollId:p.id, email:me, choice })
        });
        loadMsgs();
      };
      div.appendChild(btn);
    });
    if(p.created_by === myName){
      const del = document.createElement("button");
      del.className = "delPoll";
      del.innerText = "Delete Poll";
      del.onclick = async () => {
        await fetch("/delete-poll", {
          method:"POST", headers:{"Content-Type":"application/json"},
          body:JSON.stringify({ id:p.id })
        });
        loadMsgs();
      };
      div.appendChild(del);
    }
    box.appendChild(div);
  });
  box.scrollTop = box.scrollHeight;
}
function sendMsg(){
  const input = document.getElementById("text");
  const text = input.value.trim();
  if(!text) return;
  input.value = "";
  post({ text });
}
function sendPhoto(){
  const file = document.getElementById("photoFile").files[0];
  if(!file) return;
  const reader = new FileReader();
  reader.onload = () => post({ text:"", image:reader.result });
  reader.readAsDataURL(file);
}
let recorder = null, chunks = [];
async function toggleVoice(){
  const btn = document.getElementById("micBtn");
  if(recorder && recorder.state === "recording"){ recorder.stop(); return; }
  try{
    const stream = await navigator.mediaDevices.getUserMedia({ audio:true });
    recorder = new MediaRecorder(stream);
    chunks = [];
    recorder.ondataavailable = e => chunks.push(e.data);
    recorder.onstop = () => {
      btn.innerText = "Mic";
      stream.getTracks().forEach(t => t.stop());
      const reader = new FileReader();
      reader.onload = () => post({ text:"", audio:reader.result });
      reader.readAsDataURL(new Blob(chunks, { type:"audio/webm" }));
    };
    recorder.start();
    btn.innerText = "Stop";
  }catch(e){ alert("Please allow microphone permission"); }
}
loadMsgs();
setInterval(loadMsgs, 5000);
</script></body></html>`));

app.get("/chats", (req, res) => res.send(`<!DOCTYPE html>
<html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<title>WhatsApp</title>
<style>
*{box-sizing:border-box}
body{margin:0;font-family:'Segoe UI',Arial;background:#f0f2f5;display:flex;height:100vh;overflow:hidden}
.rail{width:64px;background:#f0f2f5;border-right:1px solid #e9edef;display:flex;flex-direction:column;align-items:center;padding:10px 0;gap:6px;flex-shrink:0}
.rail div{width:44px;height:44px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:21px;cursor:pointer;color:#54656f}
.rail div:hover{background:#e9edef}
.rail div.active{background:#d9fdd3}
.rail .spacer{flex:1}
.rail .myPhoto{overflow:hidden;background:#128c7e;color:#fff;font-weight:bold}
.rail .myPhoto img{width:100%;height:100%;object-fit:cover}
#home{width:380px;flex-shrink:0;background:#fff;border-right:1px solid #e9edef;display:flex;flex-direction:column}
.head{padding:14px 16px 8px;display:flex;align-items:center}
.head h2{margin:0;font-size:24px;color:#111b21;flex:1}
.head .dots{background:none;border:0;font-size:22px;cursor:pointer;color:#54656f;padding:6px}
.newChat{width:42px;height:42px;border-radius:50%;background:#00a884;color:#fff;border:0;font-size:22px;cursor:pointer;margin-left:6px}
.searchBar{padding:6px 14px}
.searchBar input{width:100%;padding:11px 16px;border:0;border-radius:24px;outline:none;font-size:15px;background:#f0f2f5}
.chips{display:flex;gap:8px;padding:8px 14px}
.chip{border:1px solid #e9edef;background:#fff;border-radius:18px;padding:6px 14px;font-size:14px;cursor:pointer;color:#54656f}
.chip.active{background:#d9fdd3;color:#008069;border-color:#d9fdd3;font-weight:600}
#list{flex:1;overflow-y:auto;background:#fff}
.user{display:flex;align-items:center;gap:12px;padding:10px 14px;cursor:pointer}
.user:hover{background:#f5f6f6}
.user.selected{background:#f0f2f5}
.avatar{width:49px;height:49px;border-radius:50%;background:#128c7e;color:#fff;display:flex;align-items:center;justify-content:center;font-size:21px;font-weight:bold;flex-shrink:0;overflow:hidden}
.avatar img{width:100%;height:100%;object-fit:cover}
.info{flex:1;min-width:0;border-bottom:1px solid #f0f2f5;padding-bottom:10px}
.name{font-size:17px;color:#111b21}
.last{font-size:14px;color:#667781;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:2px}
.tick{color:#53bdeb}
.timeCol{text-align:right;font-size:12px;color:#667781}
.timeCol.green{color:#00a884;font-weight:600}
.unread{background:#25d366;color:#fff;border-radius:50%;min-width:20px;height:20px;display:inline-flex;align-items:center;justify-content:center;font-size:12px;margin-top:4px;padding:0 5px}
#toast{display:none;position:fixed;top:14px;left:50%;transform:translateX(-50%);background:#111b21;color:#fff;padding:13px 20px;border-radius:24px;z-index:50;font-size:15px;box-shadow:0 4px 18px rgba(0,0,0,.3)}
#right{flex:1;display:flex;flex-direction:column;min-width:0;background:#efeae2}
#placeholder{flex:1;display:flex;align-items:center;justify-content:center;gap:34px;background:#f8f9fa;flex-wrap:wrap;padding:20px}
#placeholder .item{text-align:center;color:#3b4a54;font-size:14px;cursor:pointer}
#placeholder .circle{width:72px;height:72px;border-radius:50%;background:#f0f2f5;display:flex;align-items:center;justify-content:center;font-size:28px;margin:0 auto 10px}
#chat{display:none;flex-direction:column;height:100vh}
.chat-head{background:#f0f2f5;color:#111b21;padding:8px 16px;display:flex;align-items:center;gap:12px;position:relative}
.chat-head .avatar{width:40px;height:40px;font-size:17px}
.back{display:none;background:none;border:0;font-size:22px;cursor:pointer;color:#54656f}
.headBtn{margin-left:auto;background:none;border:0;color:#54656f;font-size:15px;cursor:pointer;padding:8px}
.dots{font-size:22px;margin-left:0}
#menu{display:none;position:absolute;right:10px;top:56px;background:#fff;color:#111;border-radius:8px;box-shadow:0 4px 18px rgba(0,0,0,.25);min-width:220px;z-index:5;overflow:hidden}
#menu div{padding:13px 16px;cursor:pointer;font-size:15px}
#menu div:hover{background:#f5f5f5}
#msgSearchBar{display:none;background:#f0f2f5;padding:8px 14px}
#msgSearchBar input{width:100%;padding:11px 16px;border:0;border-radius:24px;outline:none;font-size:15px;background:#fff}
#msgs{flex:1;overflow-y:auto;padding:16px 60px;background-size:cover;background-position:center}
.date{text-align:center;margin:12px 0}
.date span{background:#fff;color:#54656f;font-size:12px;padding:6px 12px;border-radius:8px;box-shadow:0 1px 1px rgba(0,0,0,.1)}
.bubble{max-width:60%;padding:7px 9px 5px;border-radius:8px;margin:3px 0;width:fit-content;font-size:15px;cursor:pointer;box-shadow:0 1px 1px rgba(0,0,0,.13)}
.bubble img{max-width:280px;border-radius:8px;display:block}
.me{background:#d9fdd3;margin-left:auto}
.other{background:#fff}
.replyIn{background:rgba(0,0,0,.06);border-left:3px solid #25d366;padding:6px 8px;border-radius:6px;font-size:13px;color:#555;margin-bottom:5px}
.deleted{color:#888;font-style:italic}
.meta{font-size:11px;color:#667781;float:right;margin:8px 0 0 14px}
.reactions{font-size:15px;margin-top:3px}
.translated{margin-top:6px;padding-top:6px;border-top:1px solid rgba(0,0,0,.08);color:#075e54;font-size:14px}
#msgMenu{display:none;position:fixed;background:#fff;border-radius:8px;box-shadow:0 4px 18px rgba(0,0,0,.3);min-width:220px;z-index:9;overflow:hidden}
#msgMenu div{padding:12px 16px;cursor:pointer;font-size:15px}
#msgMenu div:hover{background:#f5f5f5}
#msgMenu .reactRow{display:flex;gap:4px;font-size:23px;padding:10px 14px}
#msgMenu .reactRow span{cursor:pointer}
#replyBar{display:none;background:#f0f2f5;padding:6px 14px}
#replyBar .inner{background:#fff;border-left:4px solid #25d366;border-radius:8px;padding:8px 12px;font-size:13px;color:#555}
#replyBar button{float:right;border:0;background:none;cursor:pointer;font-size:15px}
#emojis{display:none;background:#fff;padding:10px;font-size:26px}
#emojis span{cursor:pointer;margin:5px}
#attach{display:none;background:#fff;padding:14px;gap:22px}
#attach div{text-align:center;cursor:pointer;font-size:13px;color:#555}
#attach .circle{width:54px;height:54px;border-radius:50%;color:#fff;display:flex;align-items:center;justify-content:center;font-size:13px;margin:0 auto 5px}
.row{display:flex;gap:8px;padding:8px 14px;background:#f0f2f5;align-items:center}
.inputBox{flex:1;display:flex;align-items:center;background:#fff;border-radius:26px;padding:0 6px}
.inputBox input{flex:1;padding:14px 8px;border:0;font-size:16px;outline:none;min-width:0}
.iconBtn{background:none;border:0;font-size:22px;cursor:pointer;padding:6px;color:#54656f}
.round{width:50px;height:50px;border-radius:50%;background:#00a884;color:#fff;border:0;font-size:20px;cursor:pointer;flex-shrink:0}
@media(max-width:800px){
  .rail{display:none}
  #home{width:100%}
  #right{display:none}
  body.chatOpen #home{display:none}
  body.chatOpen #right{display:flex}
  .back{display:block}
  #msgs{padding:14px}
  .bubble{max-width:82%}
}
</style></head><body>

<div id="toast"></div>

<div class="rail">
  <div class="active" title="Chats">💬</div>
  <div title="Calls" onclick="alert('Calls: open a chat and tap Video Call')">📞</div>
  <div title="Participants" onclick="location.href='/participants'">⭕</div>
  <div title="Group Chat" onclick="location.href='/group-chat'">👥</div>
  <div class="spacer"></div>
  <div title="Settings" onclick="location.href='/settings'">⚙️</div>
  <div class="myPhoto" id="myPhoto" title="Profile" onclick="location.href='/settings'">?</div>
</div>

<div id="home">
  <div class="head">
    <h2>Chats</h2>
    <button class="dots" onclick="location.href='/dashboard'">⋮</button>
    <button class="newChat" onclick="addContact()">+</button>
  </div>
  <div class="searchBar">
    <input id="searchUser" placeholder="Search or start a new chat" oninput="loadUsers()">
  </div>
  <div class="chips">
    <button class="chip active" id="chipAll" onclick="setFilter('all')">All</button>
    <button class="chip" id="chipUnread" onclick="setFilter('unread')">Unread</button>
    <button class="chip" id="chipFav" onclick="setFilter('fav')">Favourites</button>
  </div>
  <div id="list"><p style="padding:16px">Loading...</p></div>
</div>

<div id="right">
  <div id="placeholder">
    <div class="item" onclick="addContact()">
      <div class="circle">👤</div>Add contact
    </div>
    <div class="item" onclick="location.href='/participants'">
      <div class="circle">📄</div>Participants
    </div>
    <div class="item" onclick="location.href='/group-chat'">
      <div class="circle">✉️</div>Group chat
    </div>
    <div class="item" onclick="location.href='/ai-summary'">
      <div class="circle">✨</div>AI Summary
    </div>
  </div>

  <div id="chat">
    <div class="chat-head">
      <button class="back" onclick="back()">←</button>
      <div class="avatar" id="chatAvatar">?</div>
      <div>
        <div id="chatName" style="font-size:17px"></div>
        <div id="chatStatus" style="font-size:13px;color:#667781"></div>
      </div>
      <button class="headBtn" onclick="videoCall()">Video Call</button>
      <button class="headBtn dots" onclick="toggleMenu(event)">⋮</button>
      <div id="menu">
        <div onclick="togglePin()">📌 Pin / Unpin chat</div>
        <div onclick="toggleFav()">⭐ Add / remove favourite</div>
        <div onclick="toggleMsgSearch()">🔍 Search messages</div>
        <div onclick="document.getElementById('bgFile').click()">🖼️ Chat background photo</div>
        <div onclick="removeBg()">Remove background</div>
        <div onclick="deleteContact()">🗑️ Delete contact name</div>
        <div id="blockItem" onclick="toggleBlock()">🚫 Block</div>
        <div onclick="clearChat()">Clear chat</div>
        <div onclick="back()">Close chat</div>
      </div>
    </div>
    <div id="msgSearchBar">
      <input id="msgSearch" placeholder="Chat me message dhundho..." oninput="renderMsgs()">
    </div>
    <div id="msgs"></div>
    <div id="msgMenu"></div>
    <div id="contactBox" style="display:none;position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:20;align-items:center;justify-content:center">
      <div style="background:#fff;width:92%;max-width:380px;border-radius:14px;padding:24px">
        <h3 style="margin:0 0 16px;color:#111b21">New Contact</h3>
        <input id="cName" placeholder="Contact ka naam, jaise BHAI"
          style="width:100%;padding:13px;border:1px solid #ddd;border-radius:10px;margin-bottom:12px;font-size:15px">
        <input id="cEmail" type="email" placeholder="Uska email"
          style="width:100%;padding:13px;border:1px solid #ddd;border-radius:10px;font-size:15px">
        <p id="cMsg" style="color:#dc2626;min-height:18px;margin:10px 0 0"></p>
        <div style="display:flex;gap:10px;margin-top:14px">
          <button onclick="closeContact()"
            style="flex:1;padding:13px;border:0;border-radius:24px;background:#f0f2f5;cursor:pointer">Cancel</button>
          <button onclick="saveContact()"
            style="flex:1;padding:13px;border:0;border-radius:24px;background:#00a884;color:#fff;font-weight:600;cursor:pointer">Save</button>
        </div>
      </div>
    </div>
    <div id="replyBar"><div class="inner"><span id="replyText"></span><button onclick="cancelReply()">X</button></div></div>
    <div id="emojis"></div>
    <div id="attach">
      <div onclick="document.getElementById('photoFile').click()">
        <div class="circle" style="background:#e91e63">Photo</div>Gallery
      </div>
      <div onclick="document.getElementById('docFile').click()">
        <div class="circle" style="background:#7c4dff">File</div>Document
      </div>
      <div onclick="sendLocation()">
        <div class="circle" style="background:#00a884">Loc</div>Location
      </div>
    </div>
    <div class="row">
      <div class="inputBox">
        <button class="iconBtn" onclick="toggleEmoji()">😊</button>
        <input id="text" type="text" placeholder="Type a message"
          onkeydown="if(event.key==='Enter')sendMsg()" oninput="typing();toggleSend()">
        <button class="iconBtn" onclick="toggleAttach()">📎</button>
      </div>
      <input id="photoFile" type="file" accept="image/*" style="display:none" onchange="sendPhoto()">
      <input id="docFile" type="file" style="display:none" onchange="sendFile()">
      <input id="bgFile" type="file" accept="image/*" style="display:none" onchange="setBg()">
      <button class="round" id="micBtn" onclick="micOrSend()">🎤</button>
    </div>
  </div>
</div>

<script>
const me = localStorage.getItem("email");
if(!me) location.href = "/";
let other = null, timer = null, replyTo = null, filter = "all";
let allMsgs = [], prevUnread = null, otherBlocked = false, editingId = null;
const fmt = t => t ? new Date(t).toLocaleTimeString([], {hour:"numeric", minute:"2-digit"}) : "";
function ping(typingTo){
  fetch("/ping", { method:"POST", headers:{"Content-Type":"application/json"},
    body:JSON.stringify({ email:me, typingTo:typingTo || null }) });
}
ping(); setInterval(() => ping(other), 5000);
function typing(){ ping(other); }
fetch("/me?me=" + encodeURIComponent(me)).then(r => r.json()).then(d => {
  const box = document.getElementById("myPhoto");
  box.innerHTML = d.photo ? "<img src='" + d.photo + "'>" :
    (localStorage.getItem("name") || "?").charAt(0).toUpperCase();
});
function beep(){
  try{
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.connect(g); g.connect(ctx.destination);
    o.frequency.value = 880;
    g.gain.setValueAtTime(0.15, ctx.currentTime);
    o.start();
    o.stop(ctx.currentTime + 0.25);
  }catch(e){}
}
function showToast(text){
  const t = document.getElementById("toast");
  t.innerText = text;
  t.style.display = "block";
  setTimeout(() => t.style.display = "none", 3500);
}
function addContact(){
  document.getElementById("cName").value = "";
  document.getElementById("cEmail").value = "";
  document.getElementById("cMsg").innerText = "";
  document.getElementById("contactBox").style.display = "flex";
}
function closeContact(){
  document.getElementById("contactBox").style.display = "none";
}
async function saveContact(){
  const savedName = document.getElementById("cName").value.trim();
  const email = document.getElementById("cEmail").value.trim();
  if(!savedName || !email){
    document.getElementById("cMsg").innerText = "Naam aur email dono likho";
    return;
  }
  const r = await fetch("/add-contact", {
    method:"POST", headers:{"Content-Type":"application/json"},
    body:JSON.stringify({ owner:me, email, savedName })
  });
  const d = await r.json();
  if(!d.ok){
    document.getElementById("cMsg").innerText = d.msg;
    return;
  }
  closeContact();
  loadUsers();
}
async function deleteContact(){
  await fetch("/delete-contact", {
    method:"POST", headers:{"Content-Type":"application/json"},
    body:JSON.stringify({ owner:me, email:other })
  });
  showToast("Contact name deleted");
  loadUsers();
}
function setFilter(f){
  filter = f;
  document.getElementById("chipAll").classList.toggle("active", f === "all");
  document.getElementById("chipUnread").classList.toggle("active", f === "unread");
  document.getElementById("chipFav").classList.toggle("active", f === "fav");
  loadUsers();
}
function favs(){ return JSON.parse(localStorage.getItem("favs") || "[]"); }
function toggleFav(){
  let list = favs();
  list = list.includes(other) ? list.filter(x => x !== other) : [...list, other];
  localStorage.setItem("favs", JSON.stringify(list));
  loadUsers();
}
function pins(){ return JSON.parse(localStorage.getItem("pins") || "[]"); }
function togglePin(){
  let list = pins();
  list = list.includes(other) ? list.filter(x => x !== other) : [...list, other];
  localStorage.setItem("pins", JSON.stringify(list));
  loadUsers();
}
async function toggleBlock(){
  const r = await fetch("/toggle-block", {
    method:"POST", headers:{"Content-Type":"application/json"},
    body:JSON.stringify({ me, other })
  });
  const d = await r.json();
  otherBlocked = d.blocked;
  document.getElementById("blockItem").innerText =
    otherBlocked ? "✅ Unblock" : "🚫 Block";
  showToast(otherBlocked ? "Blocked" : "Unblocked");
  loadUsers();
}
function toggleMsgSearch(){
  const bar = document.getElementById("msgSearchBar");
  const show = bar.style.display !== "block";
  bar.style.display = show ? "block" : "none";
  if(!show){
    document.getElementById("msgSearch").value = "";
    renderMsgs();
  } else {
    document.getElementById("msgSearch").focus();
  }
}
function applyBg(){
  const bg = localStorage.getItem("chatBg");
  document.getElementById("msgs").style.backgroundImage =
    bg ? "url(" + bg + ")" : "";
}
function setBg(){
  const file = document.getElementById("bgFile").files[0];
  if(!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    localStorage.setItem("chatBg", reader.result);
    applyBg();
  };
  reader.readAsDataURL(file);
}
function removeBg(){
  localStorage.removeItem("chatBg");
  applyBg();
}
applyBg();

const emojiBox = document.getElementById("emojis");
"😀 😂 😍 👍 🙏 ❤️ 🔥 🎉 😢 😮 👏 💯 😊 🤣 😘 😎 🤔 😴".split(" ").forEach(e => {
  const s = document.createElement("span");
  s.innerText = e;
  s.onclick = () => { document.getElementById("text").value += e; toggleSend(); };
  emojiBox.appendChild(s);
});
function toggleEmoji(){
  emojiBox.style.display = emojiBox.style.display === "block" ? "none" : "block";
  document.getElementById("attach").style.display = "none";
}
function toggleAttach(){
  const a = document.getElementById("attach");
  a.style.display = a.style.display === "flex" ? "none" : "flex";
  emojiBox.style.display = "none";
}
function toggleMenu(e){
  e.stopPropagation();
  const m = document.getElementById("menu");
  m.style.display = m.style.display === "block" ? "none" : "block";
}
document.addEventListener("click", () => {
  document.getElementById("menu").style.display = "none";
  document.getElementById("msgMenu").style.display = "none";
});
function toggleSend(){
  const has = document.getElementById("text").value.trim();
  document.getElementById("micBtn").innerText =
    (recorder && recorder.state === "recording") ? "⏹" : (has ? "➤" : "🎤");
}
function cancelReply(){
  replyTo = null;
  document.getElementById("replyBar").style.display = "none";
}
function videoCall(){
  const room = "AIChat" + [me, other].sort().join("").replace(/[^a-z0-9]/gi, "").slice(0, 40);
  const name = encodeURIComponent(localStorage.getItem("name") || "Guest");
  window.open("https://meet.jit.si/" + room + "#userInfo.displayName=%22" + name + "%22", "_blank");
}
async function clearChat(){
  if(!confirm("Clear this chat? Messages will be removed from your side.")) return;
  await fetch("/clear-chat", {
    method:"POST", headers:{"Content-Type":"application/json"},
    body:JSON.stringify({ me, other })
  });
  loadMsgs();
}

async function loadUsers(){
  const r = await fetch("/users?me=" + encodeURIComponent(me));
  const d = await r.json();
  const totalUnread = d.users.reduce((a, u) => a + (Number(u.unread_count) || 0), 0);
  if(prevUnread !== null && totalUnread > prevUnread){
    const sender = d.users.find(u => Number(u.unread_count) > 0 && u.email !== other);
    beep();
    showToast("💬 Naya message" + (sender ? ": " + (sender.saved_name || sender.name) : ""));
  }
  prevUnread = totalUnread;
  const q = document.getElementById("searchUser").value.toLowerCase();
  const box = document.getElementById("list");
  let users = d.users.filter(u => (u.saved_name || u.name).toLowerCase().includes(q));
  if(filter === "unread") users = users.filter(u => Number(u.unread_count) > 0);
  if(filter === "fav") users = users.filter(u => favs().includes(u.email));
  users.sort((a, b) =>
    (pins().includes(b.email) ? 1 : 0) - (pins().includes(a.email) ? 1 : 0));
  if(!users.length){
    box.innerHTML = "<p style='padding:16px;color:#667781'>No chats found.</p>";
    return;
  }
  box.innerHTML = "";
  users.forEach(u => {
    const unread = Number(u.unread_count) || 0;
    const div = document.createElement("div");
    div.className = "user" + (u.email === other ? " selected" : "");
    const tick = u.last_sender === me
      ? (u.last_seen_flag ? "<span class='tick'>✓✓</span> " : "✓✓ ") : "";
    div.innerHTML =
      "<div class='avatar'>" + (u.photo ? "<img src='" + u.photo + "'>" : (u.saved_name || u.name).charAt(0).toUpperCase()) + "</div>" +
      "<div class='info'><div class='name'></div><div class='last'>" + tick + "<span class='lastText'></span></div></div>" +
      "<div class='timeCol" + (unread ? " green" : "") + "'>" + fmt(u.last_time) +
      (unread ? "<br><span class='unread'>" + unread + "</span>" : "") + "</div>";
    div.querySelector(".name").innerText =
      (pins().includes(u.email) ? "📌 " : "") +
      (u.saved_name || u.name) + (u.blocked_by_me ? " 🚫" : "");
    div.querySelector(".lastText").innerText = u.last_text || "Tap to chat";
    div.onclick = () => openChat(u);
    box.appendChild(div);
  });
}
function openChat(u){
  other = u.email;
  otherBlocked = !!u.blocked_by_me;
  document.getElementById("blockItem").innerText =
    otherBlocked ? "✅ Unblock" : "🚫 Block";
  document.body.classList.add("chatOpen");
  document.getElementById("placeholder").style.display = "none";
  document.getElementById("chat").style.display = "flex";
  document.getElementById("chatName").innerText = u.saved_name || u.name;
  document.getElementById("chatAvatar").innerHTML =
    u.photo ? "<img src='" + u.photo + "'>" : (u.saved_name || u.name).charAt(0).toUpperCase();
  loadMsgs();
  loadUsers();
  clearInterval(timer);
  timer = setInterval(loadMsgs, 3000);
}
function back(){
  clearInterval(timer);
  other = null;
  cancelReply();
  document.body.classList.remove("chatOpen");
  document.getElementById("chat").style.display = "none";
  document.getElementById("placeholder").style.display = "flex";
  loadUsers();
}
function lastSeenText(t){
  const d = new Date(Number(t)), today = new Date();
  const yest = new Date(); yest.setDate(today.getDate() - 1);
  if(d.toDateString() === today.toDateString()) return "last seen today at " + fmt(Number(t));
  if(d.toDateString() === yest.toDateString()) return "last seen yesterday at " + fmt(Number(t));
  return "last seen " + d.toLocaleDateString() + " at " + fmt(Number(t));
}
async function loadStatus(){
  const r = await fetch("/users?me=" + encodeURIComponent(me));
  const d = await r.json();
  const u = d.users.find(x => x.email === other);
  if(!u) return;
  const isTyping = u.typing_to === me && u.typing_ms && (Date.now() - u.typing_ms) < 5000;
  const isOnline = u.last_seen_ms && (Date.now() - u.last_seen_ms) < 12000;
  document.getElementById("chatStatus").innerText =
    isTyping ? "typing..." :
    isOnline ? "online" :
    u.last_seen_ms ? lastSeenText(u.last_seen_ms) : "";
}
function dayLabel(t){
  const d = new Date(t), today = new Date();
  const yest = new Date(); yest.setDate(today.getDate() - 1);
  if(d.toDateString() === today.toDateString()) return "Today";
  if(d.toDateString() === yest.toDateString()) return "Yesterday";
  return d.toLocaleDateString();
}
async function translateMsg(m, lang, bubble){
  try{
    const r = await fetch("https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=" +
      lang + "&dt=t&q=" + encodeURIComponent(m.text));
    const d = await r.json();
    const text = d[0].map(x => x[0]).join("");
    let box = bubble.querySelector(".translated");
    if(!box){
      box = document.createElement("div");
      box.className = "translated";
      bubble.appendChild(box);
    }
    box.innerText = "🌐 " + text;
  }catch(e){ showToast("Translate nahi hua"); }
}
function showMsgMenu(e, m, bubble){
  e.stopPropagation();
  const menu = document.getElementById("msgMenu");
  menu.innerHTML = "";
  const row = document.createElement("div");
  row.className = "reactRow";
  "❤️ 😂 👍 😮 😢 🙏".split(" ").forEach(emoji => {
    const s = document.createElement("span");
    s.innerText = emoji;
    s.onclick = async () => {
      await fetch("/react", {
        method:"POST", headers:{"Content-Type":"application/json"},
        body:JSON.stringify({ id:m.id, email:me, emoji })
      });
      loadMsgs();
    };
    row.appendChild(s);
  });
  menu.appendChild(row);
  const reply = document.createElement("div");
  reply.innerText = "Reply";
  reply.onclick = () => {
    replyTo = m.text || "Photo / Voice / File";
    document.getElementById("replyText").innerText = replyTo;
    document.getElementById("replyBar").style.display = "block";
    document.getElementById("text").focus();
  };
  menu.appendChild(reply);
  if(m.sender === me && m.text && !m.deleted){
    const edit = document.createElement("div");
    edit.innerText = "✏️ Edit message";
    edit.onclick = () => {
      editingId = m.id;
      const input = document.getElementById("text");
      input.value = m.text;
      input.focus();
      toggleSend();
      showToast("Message badal kar Send dabao");
    };
    menu.appendChild(edit);
  }
  if(m.text && !m.deleted){
    [["🌐 Hindi me samjho", "hi"], ["🌐 English me samjho", "en"],
     ["🌐 Gujarati me samjho", "gu"]].forEach(([label, lang]) => {
      const item = document.createElement("div");
      item.innerText = label;
      item.onclick = () => translateMsg(m, lang, bubble);
      menu.appendChild(item);
    });
  }
  if(m.sender === me && !m.deleted){
    const del = document.createElement("div");
    del.innerText = "Delete for everyone";
    del.onclick = async () => {
      await fetch("/delete-message", {
        method:"POST", headers:{"Content-Type":"application/json"},
        body:JSON.stringify({ id:m.id, me })
      });
      loadMsgs();
    };
    menu.appendChild(del);
  }
  menu.style.display = "block";
  menu.style.left = Math.min(e.clientX, innerWidth - 240) + "px";
  menu.style.top = Math.min(e.clientY, innerHeight - 360) + "px";
}
async function loadMsgs(){
  loadStatus();
  const r = await fetch("/messages?me=" + encodeURIComponent(me) + "&other=" + encodeURIComponent(other));
  const d = await r.json();
  allMsgs = d.messages;
  renderMsgs();
}
function renderMsgs(){
  const q = document.getElementById("msgSearch").value.toLowerCase();
  const box = document.getElementById("msgs");
  box.innerHTML = "";
  let lastDay = "";
  allMsgs
    .filter(m => !q || (m.text || "").toLowerCase().includes(q))
    .forEach(m => {
      const day = dayLabel(m.created_at);
      if(day !== lastDay){
        lastDay = day;
        const dd = document.createElement("div");
        dd.className = "date";
        dd.innerHTML = "<span>" + day + "</span>";
        box.appendChild(dd);
      }
      const div = document.createElement("div");
      div.className = "bubble " + (m.sender === me ? "me" : "other");
      div.onclick = e => showMsgMenu(e, m, div);
      if(m.reply_to && !m.deleted){
        const rp = document.createElement("div");
        rp.className = "replyIn";
        rp.innerText = m.reply_to;
        div.appendChild(rp);
      }
      if(m.image){
        const img = document.createElement("img");
        img.src = m.image;
        div.appendChild(img);
      }
      if(m.audio){
        const a = document.createElement("audio");
        a.controls = true; a.src = m.audio;
        div.appendChild(a);
      }
      if(m.file_data){
        const a = document.createElement("a");
        a.href = m.file_data;
        a.download = m.file_name || "file";
        a.innerText = "Download: " + (m.file_name || "file");
        div.appendChild(a);
      }
      const span = document.createElement("span");
      if(m.deleted){
        span.className = "deleted";
        span.innerText = m.sender === me ? "🚫 You deleted this message" : "🚫 This message was deleted";
      } else {
        span.innerText = m.text || "";
      }
      const meta = document.createElement("span");
      meta.className = "meta";
      meta.innerHTML = fmt(m.created_at) +
        (m.sender === me && !m.deleted
          ? (m.seen ? " <span class='tick'>✓✓</span>" : " ✓✓")
          : "");
      div.appendChild(span);
      div.appendChild(meta);
      if(m.reactions){
        const react = document.createElement("div");
        react.className = "reactions";
        react.innerText = m.reactions;
        div.appendChild(react);
      }
      box.appendChild(div);
    });
  box.scrollTop = box.scrollHeight;
}
async function post(data){
  const r = await fetch("/send-message", {
    method:"POST", headers:{"Content-Type":"application/json"},
    body:JSON.stringify({ sender:me, receiver:other, replyTo, ...data })
  });
  const d = await r.json();
  if(d.blocked) showToast("🚫 Block hai, message nahi jayega");
  cancelReply();
  loadMsgs();
  loadUsers();
}
async function sendMsg(){
  const input = document.getElementById("text");
  const text = input.value.trim();
  if(!text) return;
  input.value = "";
  toggleSend();
  if(editingId){
    await fetch("/edit-message", {
      method:"POST", headers:{"Content-Type":"application/json"},
      body:JSON.stringify({ id:editingId, me, text })
    });
    editingId = null;
    loadMsgs();
    loadUsers();
    return;
  }
  post({ text });
}
function sendPhoto(){
  const file = document.getElementById("photoFile").files[0];
  if(!file) return;
  const reader = new FileReader();
  reader.onload = () => post({ text:"", image:reader.result });
  reader.readAsDataURL(file);
}
function sendFile(){
  const file = document.getElementById("docFile").files[0];
  if(!file) return;
  const reader = new FileReader();
  reader.onload = () => post({ text:"", fileName:file.name, fileData:reader.result });
  reader.readAsDataURL(file);
}
function sendLocation(){
  if(!navigator.geolocation){ alert("Location is not supported"); return; }
  navigator.geolocation.getCurrentPosition(pos => {
    const lat = pos.coords.latitude, lon = pos.coords.longitude;
    post({ text:"My location: https://www.google.com/maps?q=" + lat + "," + lon });
  }, () => alert("Please allow location permission"));
}
let recorder = null, chunks = [];
function micOrSend(){
  if(document.getElementById```js
mentById("text").value.trim()){ sendMsg(); return; }
  toggleVoice();
}
async function toggleVoice(){
  if(recorder && recorder.state === "recording"){ recorder.stop(); return; }
  try{
    const stream = await navigator.mediaDevices.getUserMedia({ audio:true });
    recorder = new MediaRecorder(stream);
    chunks = [];
    recorder.ondataavailable = e => chunks.push(e.data);
    recorder.onstop = () => {
      stream.getTracks().forEach(t => t.stop());
      toggleSend();
      const reader = new FileReader();
      reader.onload = () => post({ text:"", audio:reader.result });
      reader.readAsDataURL(new Blob(chunks, { type:"audio/webm" }));
    };
    recorder.start();
    toggleSend();
  }catch(e){ alert("Please allow microphone permission"); }
}
loadUsers();
setInterval(loadUsers, 5000);
</script></body></html>`));

initDB()
  .then(() => app.listen(process.env.PORT || 3000,
    () => console.log("Server is running")))
  .catch(e => {
    console.log("Database error:", e.message);
    app.listen(process.env.PORT || 3000,
      () => console.log("Server is running without database"));
  });
