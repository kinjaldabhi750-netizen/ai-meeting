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

app.get("/users", async (req, res) => {
  try {
    const r = await pool.query(
      "SELECT name, email FROM app_users WHERE email <> $1 ORDER BY name",
      [req.query.me || ""]
    );
    res.json({ ok:true, users:r.rows });
  } catch (e) {
    res.json({ ok:false, users:[] });
  }
});

app.get("/messages", async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT sender, receiver, text FROM messages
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

app.get("/", (req, res) => res.send(`<!DOCTYPE html>
<html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<title>AI Meeting Assistant</title>
<style>
body{margin:0;font-family:Arial;background:linear-gradient(135deg,#0f2027,#203a43,#2c5364);color:#fff;display:flex;justify-content:center;align-items:center;min-height:100vh}
.box{background:rgba(255,255,255,.08);padding:30px;border-radius:16px;width:90%;max-width:380px;text-align:center}
input{width:100%;padding:12px;margin:8px 0;border:0;border-radius:8px;box-sizing:border-box}
button{width:100%;padding:12px;margin:8px 0;border:0;border-radius:8px;background:#00c853;color:#fff;font-size:16px;cursor:pointer}
#msg{color:#ffd54f;min-height:20px}
a{color:#80d8ff;cursor:pointer}
</style></head><body>
<div class="box">
<h1>AI Meeting Assistant</h1>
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
<title>Dashboard</title>
<style>
body{margin:0;font-family:Arial;background:linear-gradient(135deg,#0f2027,#203a43,#2c5364);color:#fff;display:flex;justify-content:center;min-height:100vh}
.box{background:rgba(255,255,255,.08);padding:20px;border-radius:16px;width:94%;max-width:420px;margin:16px 0;text-align:center;height:fit-content}
button{padding:12px;border:0;border-radius:8px;background:#00c853;color:#fff;font-size:15px;cursor:pointer}
.user{width:100%;margin:6px 0;background:rgba(255,255,255,.15);text-align:left}
#chat{display:none}
#msgs{height:300px;overflow-y:auto;text-align:left;padding:10px;background:rgba(0,0,0,.2);border-radius:10px}
.me{background:#00c853;padding:8px 12px;border-radius:12px;margin:6px 0 6px auto;width:fit-content;max-width:80%}
.other{background:#fff;color:#000;padding:8px 12px;border-radius:12px;margin:6px auto 6px 0;width:fit-content;max-width:80%}
.row{display:flex;gap:8px;margin-top:10px}
.row input{flex:1;padding:12px;border:0;border-radius:8px}
</style></head><body>
<div class="box">
<h1>AI Meeting Assistant</h1>
<h3 id="welcome"></h3>
<div id="list">
<p>Chat karva user pasand karo:</p>
<div id="users">Loading...</div>
</div>
<div id="chat">
<button onclick="back()">← Back</button>
<h3 id="chatName"></h3>
<div id="msgs"></div>
<div class="row">
<input id="text" placeholder="Message lakho">
<button onclick="sendMsg()">Send</button>
</div>
</div>
<br>
<button style="width:100%" onclick="localStorage.clear();location.href='/'">Logout</button>
</div>
<script>
const me = localStorage.getItem("email");
if(!me) location.href = "/";
document.getElementById("welcome").innerText = "Welcome " + (localStorage.getItem("name") || "");
let other = null, timer = null;

async function loadUsers(){
  const r = await fetch("/users?me=" + encodeURIComponent(me));
  const d = await r.json();
  const box = document.getElementById("users");
  if(!d.users.length){ box.innerText = "Haji bijo koi user nathi. Bija ne account banavva kaho."; return; }
  box.innerHTML = "";
  d.users.forEach(u => {
    const b = document.createElement("button");
    b.className = "user";
    b.innerText = "👤 " + u.name;
    b.onclick = () => openChat(u);
    box.appendChild(b);
  });
}
function openChat(u){
  other = u.email;
  document.getElementById("list").style.display = "none";
  document.getElementById("chat").style.display = "block";
  document.getElementById("chatName").innerText = u.name;
  loadMsgs();
  timer = setInterval(loadMsgs, 3000);
}
function back(){
  clearInterval(timer);
  document.getElementById("chat").style.display = "none";
  document.getElementById("list").style.display = "block";
  loadUsers();
}
async function loadMsgs(){
  const r = await fetch("/messages?me=" + encodeURIComponent(me) + "&other=" + encodeURIComponent(other));
  const d = await r.json();
  const box = document.getElementById("msgs");
  box.innerHTML = "";
  d.messages.forEach(m => {
    const div = document.createElement("div");
    div.className = m.sender === me ? "me" : "other";
    div.innerText = m.text;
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
</script></body></html>`));

app.listen(process.env.PORT || 3000, () => console.log("Server is running"));
