const express = require("express");
const crypto = require("crypto");
const { Pool } = require("pg");
const app = express();
app.use(express.json());

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }
});

pool.query(`CREATE TABLE IF NOT EXISTS app_users (
  id SERIAL PRIMARY KEY,
  name TEXT,
  email TEXT UNIQUE,
  password TEXT
)`).then(() => console.log("Database ready"))
  .catch(e => console.log("Database error:", e.message));

pool.query(`CREATE TABLE IF NOT EXISTS messages (
  id SERIAL PRIMARY KEY,
  sender TEXT,
  receiver TEXT,
  text TEXT,
  created_at TIMESTAMP DEFAULT NOW()
)`).catch(e => console.log("Messages table error:", e.message));

pool.query(`ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS seen BOOLEAN DEFAULT FALSE`
).catch(e => console.log("Messages seen error:", e.message));

pool.query(`CREATE TABLE IF NOT EXISTS meetings (
  id SERIAL PRIMARY KEY,
  title TEXT,
  date TEXT,
  time TEXT,
  host TEXT,
  created_at TIMESTAMP DEFAULT NOW()
)`).catch(e => console.log("Meetings table error:", e.message));

pool.query(`ALTER TABLE meetings
  ADD COLUMN IF NOT EXISTS full_name TEXT,
  ADD COLUMN IF NOT EXISTS gender TEXT,
  ADD COLUMN IF NOT EXISTS username TEXT,
  ADD COLUMN IF NOT EXISTS meeting_password TEXT,
  ADD COLUMN IF NOT EXISTS department TEXT,
  ADD COLUMN IF NOT EXISTS location TEXT`
).catch(e => console.log("Meetings columns error:", e.message));

pool.query(`CREATE TABLE IF NOT EXISTS summaries (
  id SERIAL PRIMARY KEY,
  email TEXT,
  title TEXT,
  notes TEXT,
  summary TEXT,
  created_at TIMESTAMP DEFAULT NOW()
)`).catch(e => console.log("Summaries table error:", e.message));

const otps = {};
const resets = {};
const hash = p => crypto.createHash("sha256").update(p).digest("hex");
const makeOtp = () => Math.floor(100000 + Math.random() * 900000).toString();
const findUser = async email => {
  const r = await pool.query("SELECT * FROM app_users WHERE email=$1", [email]);
  return r.rows[0];
};

async function sendOTP(email, otp) {
  const res = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: {
      "api-key": process.env.BREVO_API_KEY,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      sender: { email: process.env.EMAIL_USER, name: "AI Meeting" },
      to: [{ email }],
      subject: "Your OTP Code",
      htmlContent: `<h2>Your OTP is: ${otp}</h2><p>This OTP is valid for 5 minutes.</p>`
    })
  });
  if (!res.ok) throw new Error(await res.text());
}

app.post("/send-otp", async (req, res) => {
  try {
    const { name, email, password } = req.body;
    if (!name || !email || !password) return res.json({ ok:false, msg:"Please fill all fields" });
    if (await findUser(email)) return res.json({ ok:false, msg:"This email is already registered. Please login." });
    const otp = makeOtp();
    otps[email] = { otp, time: Date.now(), name, pass: hash(password) };
    await sendOTP(email, otp);
    res.json({ ok:true, msg:"OTP sent. Please check your email." });
  } catch (e) {
    console.log("OTP error:", e.message);
    res.json({ ok:false, msg:"OTP could not be sent. Please try again." });
  }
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
  } catch (e) {
    console.log("Save error:", e.message);
    res.json({ ok:false, msg:"Account could not be saved. Please try again." });
  }
});

app.post("/login", async (req, res) => {
  try {
    const { email, password } = req.body;
    const u = await findUser(email);
    if (!u || u.password !== hash(password || "")) return res.json({ ok:false, msg:"Wrong email or password" });
    res.json({ ok:true, msg:"Welcome " + u.name, name:u.name, email:u.email });
  } catch (e) {
    res.json({ ok:false, msg:"Login failed. Please try again." });
  }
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
  } catch (e) {
    console.log("OTP error:", e.message);
    res.json({ ok:false, msg:"OTP could not be sent. Please try again." });
  }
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
  } catch (e) {
    res.json({ ok:false, msg:"Password could not be changed." });
  }
});

app.post("/update-name", async (req, res) => {
  try {
    const { email, name } = req.body;
    if (!name) return res.json({ ok:false, msg:"Please enter your name" });
    await pool.query("UPDATE app_users SET name=$1 WHERE email=$2", [name, email]);
    res.json({ ok:true, msg:"Name updated", name });
  } catch (e) {
    res.json({ ok:false, msg:"Name could not be updated" });
  }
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
  } catch (e) {
    res.json({ ok:false, msg:"Password could not be changed" });
  }
});

app.get("/users", async (req, res) => {
  try {
    const me = req.query.me || "";
    const r = await pool.query(
      `SELECT u.name, u.email,
        (SELECT text FROM messages
         WHERE (sender=$1 AND receiver=u.email) OR (sender=u.email AND receiver=$1)
         ORDER BY id DESC LIMIT 1) AS last_text,
        (SELECT created_at FROM messages
         WHERE (sender=$1 AND receiver=u.email) OR (sender=u.email AND receiver=$1)
         ORDER BY id DESC LIMIT 1) AS last_time
       FROM app_users u
       WHERE u.email <> $1
       ORDER BY last_time DESC NULLS LAST, u.name`,
      [me]
    );
    res.json({ ok:true, users:r.rows });
  } catch (e) {
    res.json({ ok:false, users:[] });
  }
});

app.get("/messages", async (req, res) => {
  try {
    await pool.query(
      "UPDATE messages SET seen=TRUE WHERE sender=$1 AND receiver=$2 AND seen=FALSE",
      [req.query.other, req.query.me]
    );
    const r = await pool.query(
      `SELECT sender, receiver, text, created_at, seen FROM messages
       WHERE (sender=$1 AND receiver=$2) OR (sender=$2 AND receiver=$1)
       ORDER BY id`,
      [req.query.me, req.query.other]
    );
    res.json({ ok:true, messages:r.rows });
  } catch (e) {
    res.json({ ok:false, messages:[] });
  }
});

app.post("/send-message", async (req, res) => {
  try {
    const { sender, receiver, text } = req.body;
    if (!sender || !receiver || !text) return res.json({ ok:false });
    await pool.query(
      "INSERT INTO messages (sender, receiver, text) VALUES ($1,$2,$3)",
      [sender, receiver, text]
    );
    res.json({ ok:true });
  } catch (e) {
    res.json({ ok:false });
  }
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
    console.log("Meeting error:", e.message);
    res.json({ ok:false, msg:"Meeting could not be saved" });
  }
});

app.get("/meetings", async (req, res) => {
  try {
    const r = await pool.query("SELECT * FROM meetings ORDER BY date, time");
    res.json({ ok:true, meetings:r.rows });
  } catch (e) {
    res.json({ ok:false, meetings:[] });
  }
});

app.post("/delete-meeting", async (req, res) => {
  try {
    await pool.query("DELETE FROM meetings WHERE id=$1", [req.body.id]);
    res.json({ ok:true });
  } catch (e) {
    res.json({ ok:false });
  }
});

function makeSummary(text) {
  const sentences = text.replace(/\s+/g, " ").match(/[^.!?]+[.!?]+/g) || [text];
  const clean = sentences.map(s => s.trim()).filter(s => s.length > 15);
  if (clean.length <= 3) return clean.map(s => "- " + s).join("\n");
  const words = {};
  text.toLowerCase().replace(/[^a-z0-9 ]/g, "").split(" ")
    .forEach(w => { if (w.length > 3) words[w] = (words[w] || 0) + 1; });
  const scored = clean.map((s, i) => ({
    s, i,
    score: s.toLowerCase().split(" ").reduce((a, w) => a + (words[w] || 0), 0)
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
  } catch (e) {
    res.json({ ok:false, msg:"Summary could not be made" });
  }
});

app.get("/summaries", async (req, res) => {
  try {
    const r = await pool.query(
      "SELECT * FROM summaries WHERE email=$1 ORDER BY id DESC",
      [req.query.me]
    );
    res.json({ ok:true, summaries:r.rows });
  } catch (e) {
    res.json({ ok:false, summaries:[] });
  }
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
.sidebar{width:230px;min-height:100vh;background:linear-gradient(180deg,#312e81,#1e293b 45%,#0f172a);color:#cbd5e1;padding:22px 14px;position:sticky;top:0;height:100vh}
.logo{color:#fff;font-size:20px;font-weight:bold;padding:4px 10px 22px;letter-spacing:.3px}
.menu a{display:block;color:#cbd5e1;text-decoration:none;padding:12px 14px;border-radius:10px;margin:4px 0;font-size:15px;cursor:pointer;transition:.2s}
.menu a:hover{background:rgba(255,255,255,.1);color:#fff;transform:translateX(4px)}
.menu a.active{background:linear-gradient(135deg,#6366f1,#a855f7);color:#fff;box-shadow:0 6px 16px rgba(99,102,241,.45)}
.main{flex:1;padding:20px 28px;min-width:0}
.topbar{display:flex;justify-content:space-between;align-items:center;gap:16px}
.topbar h2{margin:0;font-size:23px;color:#1e293b}
.search{flex:1;max-width:420px;padding:12px 18px;border:1px solid #e2e8f0;border-radius:24px;outline:none;background:#fff;box-shadow:0 2px 8px rgba(0,0,0,.04)}
.search:focus{border-color:#6366f1;box-shadow:0 0 0 4px rgba(99,102,241,.15)}
.profile{display:flex;align-items:center;gap:10px;font-weight:600;color:#1e293b;background:#fff;padding:6px 14px 6px 6px;border-radius:24px;box-shadow:0 2px 8px rgba(0,0,0,.05)}
.avatar{width:40px;height:40px;border-radius:50%;background:linear-gradient(135deg,#6366f1,#a855f7);color:#fff;display:flex;align-items:center;justify-content:center;font-weight:bold}
.welcome{margin-top:20px;color:#fff;border-radius:18px;padding:32px;box-shadow:0 14px 30px rgba(99,102,241,.35);background:radial-gradient(circle at 88% 15%,rgba(255,255,255,.28) 0 70px,transparent 71px),radial-gradient(circle at 96% 90%,rgba(255,255,255,.18) 0 95px,transparent 96px),linear-gradient(135deg,#6366f1,#8b5cf6 55%,#c026d3)}
.welcome h1{margin:0 0 8px;font-size:30px}
.welcome p{margin:0;opacity:.92}
.stats{display:grid;grid-template-columns:repeat(4,1fr);gap:18px;margin-top:20px}
.stat{background:#fff;border-radius:16px;padding:22px;box-shadow:0 4px 14px rgba(0,0,0,.05);border-top:5px solid #6366f1;transition:.2s}
.stat:nth-child(2){border-top-color:#22c55e}
.stat:nth-child(3){border-top-color:#f59e0b}
.stat:nth-child(4){border-top-color:#ec4899}
.stat:hover{transform:translateY(-5px);box-shadow:0 12px 24px rgba(0,0,0,.1)}
.stat h2{margin:0;font-size:30px;color:#1e293b}
.stat p{margin:5px 0 0;color:#64748b}
.cols{display:grid;grid-template-columns:2fr 1fr;gap:18px;margin-top:20px}
.panel{background:#fff;border-radius:16px;padding:22px;box-shadow:0 4px 14px rgba(0,0,0,.05)}
.panel h3{margin:0 0 14px;color:#1e293b}
.meeting{display:flex;justify-content:space-between;align-items:center;padding:12px 0;border-bottom:1px solid #f1f5f9}
.meeting b{color:#1e293b}
.meeting small{color:#64748b;display:block;margin-top:3px}
.join{background:linear-gradient(135deg,#6366f1,#a855f7);color:#fff;border:0;padding:9px 20px;border-radius:9px;cursor:pointer;box-shadow:0 6px 14px rgba(99,102,241,.35)}
.activity{padding:10px 0 10px 14px;border-bottom:1px solid #f1f5f9;border-left:3px solid #6366f1;color:#334155;font-size:14px;margin-bottom:6px}
.activity small{color:#94a3b8;display:block;margin-top:2px}
.quick{display:grid;grid-template-columns:repeat(4,1fr);gap:18px;margin-top:20px}
.quick button{border:0;border-radius:16px;padding:24px 10px;font-size:16px;font-weight:600;cursor:pointer;color:#fff;transition:.2s;box-shadow:0 8px 18px rgba(0,0,0,.12)}
.quick button:nth-child(1){background:linear-gradient(135deg,#6366f1,#818cf8)}
.quick button:nth-child(2){background:linear-gradient(135deg,#0ea5e9,#38bdf8)}
.quick button:nth-child(3){background:linear-gradient(135deg,#f59e0b,#fbbf24)}
.quick button:nth-child(4){background:linear-gradient(135deg,#22c55e,#4ade80)}
.quick button:hover{transform:translateY(-5px);filter:brightness(1.06)}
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
    <a onclick="location.href='/chats'">Group Chat</a>
    <a onclick="location.href='/participants'">Participants</a>
    <a onclick="location.href='/ai-summary'">AI Summary</a>
    <a onclick="location.href='/settings'">Settings</a>
    <a onclick="localStorage.clear();location.href='/'">Logout</a>
  </div>
</div>

<div class="main">
  <div class="topbar">
    <h2>Dashboard</h2>
    <input class="search" placeholder="Search meetings...">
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
    <div class="stat"><h2 id="totalMeetings">0</h2><p>Total Meetings</p></div>
    <div class="stat"><h2 id="upcoming">0</h2><p>Upcoming</p></div>
    <div class="stat"><h2 id="participants">1</h2><p>Participants</p></div>
    <div class="stat"><h2 id="summaryCount">0</h2><p>AI Summaries</p></div>
  </div>

  <div class="cols">
    <div class="panel">
      <h3>Upcoming Meetings</h3>
      <div id="meetingList">Loading...</div>
    </div>
    <div class="panel">
      <h3>Recent Activity</h3>
      <div class="activity">You logged in<small>Just now</small></div>
      <div class="activity">Dashboard opened<small>Just now</small></div>
    </div>
  </div>

  <div class="quick">
    <button onclick="location.href='/schedule'">Create Meeting</button>
    <button onclick="location.href='/all-meetings'">Join Meeting</button>
    <button onclick="location.href='/schedule'">Schedule</button>
    <button onclick="location.href='/chats'">Chat</button>
  </div>
</div>

<script>
const name = localStorage.getItem("name") || "";
const email = localStorage.getItem("email");
if(!email) location.href = "/";
document.getElementById("welcome").innerText = "Welcome, " + name;
document.getElementById("profileName").innerText = name;
document.getElementById("avatar").innerText = name.charAt(0).toUpperCase();
fetch("/users?me=" + encodeURIComponent(email))
  .then(r => r.json())
  .then(d => document.getElementById("participants").innerText = d.users.length + 1);
fetch("/summaries?me=" + encodeURIComponent(email))
  .then(r => r.json())
  .then(d => document.getElementById("summaryCount").innerText = d.summaries.length);
fetch("/meetings")
  .then(r => r.json())
  .then(d => {
    const today = new Date().toISOString().slice(0,10);
    const upcoming = d.meetings.filter(m => m.date >= today);
    document.getElementById("totalMeetings").innerText = d.meetings.length;
    document.getElementById("upcoming").innerText = upcoming.length;
    const box = document.getElementById("meetingList");
    if(!upcoming.length){
      box.innerHTML = "<div class='meeting'><div><b>No meetings scheduled</b><small>Create your first meeting</small></div><button class='join' onclick=\\"location.href='/schedule'\\">Create</button></div>";
      return;
    }
    box.innerHTML = "";
    upcoming.slice(0,5).forEach(m => {
      const div = document.createElement("div");
      div.className = "meeting";
      div.innerHTML = "<div><b></b><small>" + m.date + " at " + m.time + "</small></div><button class='join'>Join</button>";
      div.querySelector("b").innerText = m.title;
      div.querySelector("button").onclick = () => location.href = "/join?id=" + m.id + "&title=" + encodeURIComponent(m.title);
      box.appendChild(div);
    });
  });
</script></body></html>`));

app.get("/schedule", (req, res) => res.send(`<!DOCTYPE html>
<html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Schedule Meeting</title>
<style>
body{margin:0;font-family:'Segoe UI',Arial;background:linear-gradient(135deg,#eef2ff,#fdf4ff);display:flex;justify-content:center;padding:24px 0}
.box{background:#fff;padding:30px;border-radius:18px;width:92%;max-width:460px;box-shadow:0 14px 30px rgba(99,102,241,.2)}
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
<h2>Schedule Meeting</h2>
<p>Fill the details and save your meeting.</p>

<label>Full Name</label>
<input id="fullName" placeholder="Enter your full name">

<label>Project Title</label>
<input id="title" placeholder="Example: Project Discussion">

<label>Date</label>
<input id="date" type="date">

<label>Time</label>
<input id="time" type="time">

<label>Gender</label>
<select id="gender">
  <option value="">Select Gender</option>
  <option>Male</option>
  <option>Female</option>
  <option>Other</option>
</select>

<label>Username</label>
<input id="username" placeholder="Enter username">

<label>Password</label>
<input id="password" type="password" placeholder="Enter password">

<label>Confirm Password</label>
<input id="confirmPassword" type="password" placeholder="Enter password again">

<label>Department</label>
<select id="department">
  <option value="">Select Department</option>
  <option>IT</option>
  <option>HR</option>
  <option>Sales</option>
  <option>Marketing</option>
  <option>Finance</option>
  <option>Other</option>
</select>

<label>Location</label>
<input id="location" placeholder="Your current location">
<button class="loc" onclick="getLocation()">Use My Current Location</button>

<button onclick="save()">Schedule Meeting</button>
<button class="back" onclick="location.href='/dashboard'">Back to Dashboard</button>
<p id="msg"></p>
</div>
<script>
if(!localStorage.getItem("email")) location.href = "/";
document.getElementById("fullName").value = localStorage.getItem("name") || "";
const v = id => document.getElementById(id).value.trim();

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
    }catch(e){
      document.getElementById("location").value = lat + ", " + lon;
    }
    msg.innerText = "Location added";
  }, () => {
    msg.innerText = "Please allow location permission";
  });
}

async function save(){
  const r = await fetch("/create-meeting", {
    method:"POST",
    headers:{"Content-Type":"application/json"},
    body:JSON.stringify({
      fullName:v("fullName"), title:v("title"), date:v("date"), time:v("time"),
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
.wrap{width:94%;max-width:640px;margin:26px 0}
h2{color:#1e293b}
.card{background:#fff;border-radius:14px;padding:18px;margin:12px 0;box-shadow:0 4px 14px rgba(0,0,0,.05);display:flex;justify-content:space-between;align-items:center}
.card b{color:#1e293b}
.card small{color:#64748b;display:block;margin-top:4px}
.join{background:linear-gradient(135deg,#6366f1,#a855f7);color:#fff;border:0;padding:9px 16px;border-radius:9px;cursor:pointer;margin-right:8px}
.del{background:#fee2e2;color:#dc2626;border:0;padding:9px 16px;border-radius:9px;cursor:pointer}
.back{background:linear-gradient(135deg,#6366f1,#a855f7);color:#fff;border:0;padding:12px 22px;border-radius:10px;cursor:pointer}
</style></head><body>
<div class="wrap">
<button class="back" onclick="location.href='/dashboard'">Back to Dashboard</button>
<h2>All Meetings</h2>
<div id="list">Loading...</div>
</div>
<script>
if(!localStorage.getItem("email")) location.href = "/";
async function load(){
  const r = await fetch("/meetings");
  const d = await r.json();
  const box = document.getElementById("list");
  if(!d.meetings.length){ box.innerHTML = "<p>No meetings yet.</p>"; return; }
  box.innerHTML = "";
  d.meetings.forEach(m => {
    const div = document.createElement("div");
    div.className = "card";
    div.innerHTML = "<div><b></b><small>" + m.date + " at " + m.time + "</small><small class='extra'></small></div><div><button class='join'>Join</button><button class='del'>Delete</button></div>";
    div.querySelector("b").innerText = m.title;
    div.querySelector(".extra").innerText =
      [m.full_name, m.department, m.location].filter(Boolean).join(" | ");
    div.querySelector(".join").onclick = () =>
      location.href = "/join?id=" + m.id + "&title=" + encodeURIComponent(m.title);
    div.querySelector(".del").onclick = async () => {
      await fetch("/delete-meeting", {
        method:"POST",
        headers:{"Content-Type":"application/json"},
        body:JSON.stringify({ id:m.id })
      });
      load();
    };
    box.appendChild(div);
  });
}
load();
</script></body></html>`));

app.get("/join", (req, res) => res.send(`<!DOCTYPE html>
<html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Join Meeting</title>
<style>
body{margin:0;font-family:'Segoe UI',Arial;background:#0f172a}
.head{display:flex;justify-content:space-between;align-items:center;padding:12px 18px;color:#fff}
.head b{font-size:17px}
.head button{background:#dc2626;color:#fff;border:0;padding:10px 20px;border-radius:9px;cursor:pointer;font-weight:600}
iframe{width:100%;height:calc(100vh - 58px);border:0;display:block}
</style></head><body>
<div class="head">
  <b id="title">Meeting</b>
  <button onclick="location.href='/dashboard'">Leave Meeting</button>
</div>
<iframe id="video" allow="camera; microphone; fullscreen; display-capture; autoplay"></iframe>
<script>
if(!localStorage.getItem("email")) location.href = "/";
const q = new URLSearchParams(location.search);
const id = q.get("id") || "1";
document.getElementById("title").innerText = q.get("title") || "Meeting";
const room = "AIMeetingAssistantRoom" + id;
const name = encodeURIComponent(localStorage.getItem("name") || "Guest");
document.getElementById("video").src =
  "https://meet.jit.si/" + room + "#userInfo.displayName=%22" + name + "%22";
</script></body></html>`));

app.get("/participants", (req, res) => res.send(`<!DOCTYPE html>
<html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Participants</title>
<style>
body{margin:0;font-family:'Segoe UI',Arial;background:linear-gradient(135deg,#eef2ff,#fdf4ff);display:flex;justify-content:center}
.wrap{width:94%;max-width:640px;margin:26px 0}
h2{color:#1e293b}
.card{background:#fff;border-radius:14px;padding:16px 18px;margin:12px 0;box-shadow:0 4px 14px rgba(0,0,0,.05);display:flex;align-items:center;gap:14px}
.avatar{width:50px;height:50px;border-radius:50%;background:linear-gradient(135deg,#6366f1,#a855f7);color:#fff;display:flex;align-items:center;justify-content:center;font-size:21px;font-weight:bold;flex-shrink:0}
.card b{color:#1e293b}
.card small{color:#64748b;display:block;margin-top:3px}
.chat{margin-left:auto;background:linear-gradient(135deg,#22c55e,#4ade80);color:#fff;border:0;padding:9px 18px;border-radius:9px;cursor:pointer}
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
fetch("/users?me=" + encodeURIComponent(me))
  .then(r => r.json())
  .then(d => {
    const box = document.getElementById("list");
    const meCard = document.createElement("div");
    meCard.className = "card";
    meCard.innerHTML = "<div class='avatar'>" + (localStorage.getItem("name") || "?").charAt(0).toUpperCase() + "</div><div><b></b><small>" + me + " (You)</small></div>";
    meCard.querySelector("b").innerText = localStorage.getItem("name") || "";
    box.innerHTML = "";
    box.appendChild(meCard);
    d.users.forEach(u => {
      const div = document.createElement("div");
      div.className = "card";
      div.innerHTML = "<div class='avatar'>" + u.name.charAt(0).toUpperCase() + "</div><div><b></b><small>" + u.email + "</small></div><button class='chat'>Chat</button>";
      div.querySelector("b").innerText = u.name;
      div.querySelector("button").onclick = () => location.href = "/chats";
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
.box{background:#fff;padding:28px;border-radius:18px;box-shadow:0 14px 30px rgba(99,102,241,.15)}
h2{margin:0 0 6px;color:#1e293b}
p{color:#64748b}
label{display:block;font-size:14px;font-weight:600;color:#334155;margin:14px 0 6px}
input,textarea{width:100%;padding:13px;border:1px solid #e2e8f0;border-radius:10px;box-sizing:border-box;font-size:15px;font-family:inherit}
textarea{min-height:170px;resize:vertical}
button{width:100%;padding:14px;margin-top:18px;border:0;border-radius:10px;background:linear-gradient(135deg,#6366f1,#a855f7);color:#fff;font-size:16px;font-weight:600;cursor:pointer}
.back{width:auto;padding:12px 22px;margin:0 0 16px}
#result{display:none;background:#eef2ff;border-radius:12px;padding:18px;margin-top:18px;white-space:pre-line;color:#1e293b;line-height:1.6}
#msg{color:#dc2626;text-align:center}
.card{background:#fff;border-radius:14px;padding:18px;margin:12px 0;box-shadow:0 4px 14px rgba(0,0,0,.05)}
.card b{color:#1e293b}
.card div{white-space:pre-line;color:#334155;margin-top:8px;line-height:1.6}
</style></head><body>
<div class="wrap">
<button class="back" onclick="location.href='/dashboard'">Back to Dashboard</button>
<div class="box">
<h2>AI Summary</h2>
<p>Paste your meeting notes and get a short summary.</p>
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
    method:"POST",
    headers:{"Content-Type":"application/json"},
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
    div.innerHTML = "<b></b><div></div>";
    div.querySelector("b").innerText = s.title;
    div.querySelector("div").innerText = s.summary;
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
.box{background:#fff;padding:30px;border-radius:18px;width:92%;max-width:460px;box-shadow:0 14px 30px rgba(99,102,241,.2)}
h2{margin:0 0 6px;color:#1e293b}
h3{color:#1e293b;margin:26px 0 0}
p{color:#64748b}
label{display:block;font-size:14px;font-weight:600;color:#334155;margin:14px 0 6px}
input{width:100%;padding:13px;border:1px solid #e2e8f0;border-radius:10px;box-sizing:border-box;font-size:15px}
input:disabled{background:#f8fafc;color:#64748b}
button{width:100%;padding:14px;margin-top:18px;border:0;border-radius:10px;background:linear-gradient(135deg,#6366f1,#a855f7);color:#fff;font-size:16px;font-weight:600;cursor:pointer}
.back{background:#f1f5f9;color:#334155}
#msg{color:#16a34a;text-align:center;min-height:20px}
</style></head><body>
<div class="box">
<h2>Settings</h2>
<p>Update your profile and password.</p>

<label>Full Name</label>
<input id="name">
<label>Email</label>
<input id="email" disabled>
<button onclick="saveName()">Save Name</button>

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
const say = t => document.getElementById("msg").innerText = t;
async function post(url, data){
  const r = await fetch(url, {
    method:"POST",
    headers:{"Content-Type":"application/json"},
    body:JSON.stringify(data)
  });
  return r.json();
}
async function saveName(){
  const d = await post("/update-name", {
    email:me,
    name:document.getElementById("name").value.trim()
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

app.get("/chats", (req, res) => res.send(`<!DOCTYPE html>
<html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Chats</title>
<style>
*{box-sizing:border-box}
body{margin:0;font-family:Arial;background:#111b21;display:flex;justify-content:center}
#home,#chat{width:100%;max-width:430px;background:#ece5dd;box-shadow:0 0 20px rgba(0,0,0,.4)}
#home{min-height:100vh}
.header{background:#075e54;color:#fff;padding:14px 16px;display:flex;justify-content:space-between;align-items:center;position:sticky;top:0}
.header h2{margin:0;font-size:20px}
.header button{background:none;border:0;color:#fff;font-size:15px;cursor:pointer}
#list{background:#fff;min-height:100vh}
.user{display:flex;align-items:center;gap:12px;padding:12px 16px;border-bottom:1px solid #eee;cursor:pointer}
.avatar{width:50px;height:50px;border-radius:50%;background:#128c7e;color:#fff;display:flex;align-items:center;justify-content:center;font-size:22px;font-weight:bold;flex-shrink:0}
.info{flex:1;min-width:0}
.name{font-size:17px;color:#111}
.last{font-size:14px;color:#667781;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.time{font-size:12px;color:#667781}
#chat{display:none;flex-direction:column;height:100vh}
.chat-head{background:#075e54;color:#fff;padding:10px 12px;display:flex;align-items:center;gap:10px}
.chat-head .avatar{width:40px;height:40px;font-size:18px;background:#25d366}
.back{background:none;border:0;color:#fff;font-size:22px;cursor:pointer}
#msgs{flex:1;overflow-y:auto;padding:14px;background:#ece5dd}
.bubble{max-width:78%;padding:8px 10px 5px;border-radius:8px;margin:5px 0;width:fit-content;box-shadow:0 1px 1px rgba(0,0,0,.15);font-size:15px}
.me{background:#dcf8c6;margin-left:auto}
.other{background:#fff}
.meta{font-size:11px;color:#667781;text-align:right;margin-left:14px}
.tick{color:#34b7f1}
.row{display:flex;gap:8px;padding:8px;background:#f0f0f0}
.row input{flex:1;padding:13px 16px;border:0;border-radius:24px;font-size:16px;outline:none}
.send{height:50px;padding:0 18px;border:0;border-radius:24px;background:#25d366;color:#fff;font-size:15px;cursor:pointer}
</style></head><body>

<div id="home">
  <div class="header">
    <h2><span style="cursor:pointer" onclick="location.href='/dashboard'">←</span> Chats</h2>
    <button onclick="localStorage.clear();location.href='/'">Logout</button>
  </div>
  <div id="list"><p style="padding:16px">Loading...</p></div>
</div>

<div id="chat">
  <div class="chat-head">
    <button class="back" onclick="back()">←</button>
    <div class="avatar" id="chatAvatar">?</div>
    <div>
      <div id="chatName" style="font-size:17px"></div>
      <div style="font-size:12px;opacity:.85">online</div>
    </div>
  </div>
  <div id="msgs"></div>
  <div class="row">
    <input id="text" placeholder="Message" onkeydown="if(event.key==='Enter')sendMsg()">
    <button class="send" onclick="sendMsg()">Send</button>
  </div>
</div>

<script>
const me = localStorage.getItem("email");
if(!me) location.href = "/";
let other = null, timer = null;

const fmt = t => t ? new Date(t).toLocaleTimeString([], {hour:"numeric", minute:"2-digit"}) : "";

async function loadUsers(){
  const r = await fetch("/users?me=" + encodeURIComponent(me));
  const d = await r.json();
  const box = document.getElementById("list");
  if(!d.users.length){
    box.innerHTML = "<p style='padding:16px'>No other users yet. Ask someone to create an account.</p>";
    return;
  }
  box.innerHTML = "";
  d.users.forEach(u => {
    const div = document.createElement("div");
    div.className = "user";
    div.innerHTML =
      "<div class='avatar'>" + u.name.charAt(0).toUpperCase() + "</div>" +
      "<div class='info'><div class='name'></div><div class='last'></div></div>" +
      "<div class='time'>" + fmt(u.last_time) + "</div>";
    div.querySelector(".name").innerText = u.name;
    div.querySelector(".last").innerText = u.last_text || "Tap to chat";
    div.onclick = () => openChat(u);
    box.appendChild(div);
  });
}
function openChat(u){
  other = u.email;
  document.getElementById("home").style.display = "none";
  document.getElementById("chat").style.display = "flex";
  document.getElementById("chatName").innerText = u.name;
  document.getElementById("chatAvatar").innerText = u.name.charAt(0).toUpperCase();
  loadMsgs();
  timer = setInterval(loadMsgs, 3000);
}
function back(){
  clearInterval(timer);
  document.getElementById("chat").style.display = "none";
  document.getElementById("home").style.display = "block";
  loadUsers();
}
async function loadMsgs(){
  const r = await fetch("/messages?me=" + encodeURIComponent(me) + "&other=" + encodeURIComponent(other));
  const d = await r.json();
  const box = document.getElementById("msgs");
  box.innerHTML = "";
  d.messages.forEach(m => {
    const div = document.createElement("div");
    div.className = "bubble " + (m.sender === me ? "me" : "other");
    const span = document.createElement("span");
    span.innerText = m.text;
    const meta = document.createElement("span");
    meta.className = "meta";
    meta.innerHTML = fmt(m.created_at) +
      (m.sender === me
        ? (m.seen ? " <span class='tick'>✓✓</span>" : " ✓")
        : "");
    div.appendChild(span);
    div.appendChild(meta);
    box.appendChild(div);
  });
  box.scrollTop = box.scrollHeight;
}
async function sendMsg(){
  const input = document.getElementById("text");
  const text = input.value.trim();
  if(!text) return;
  input.value = "";
  await fetch("/send-message", {
    method:"POST",
    headers:{"Content-Type":"application/json"},
    body:JSON.stringify({ sender:me, receiver:other, text })
  });
  loadMsgs();
}
loadUsers();
setInterval(() => {
  if(document.getElementById("home").style.display !== "none") loadUsers();
}, 5000);
</script></body></html>`));

app.listen(process.env.PORT || 3000, () => console.log("Server is running"));
