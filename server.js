const express = require("express");
const crypto = require("crypto");
const app = express();
app.use(express.json());

const users = {};   // email -> {name, pass}
const otps = {};    // email -> {otp, time, name, pass}
const hash = p => crypto.createHash("sha256").update(p).digest("hex");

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
    if (users[email]) return res.json({ ok:false, msg:"This email is already registered. Please login." });
    const otp = Math.floor(100000 + Math.random() * 900000).toString();
    otps[email] = { otp, time: Date.now(), name, pass: hash(password) };
    await sendOTP(email, otp);
    res.json({ ok:true, msg:"OTP sent. Please check your email." });
  } catch (e) {
    console.log("OTP error:", e.message);
    res.json({ ok:false, msg:"OTP could not be sent. Please try again." });
  }
});

app.post("/verify-otp", (req, res) => {
  const { email, otp } = req.body;
  const data = otps[email];
  if (!data) return res.json({ ok:false, msg:"Please request an OTP first" });
  if (Date.now() - data.time > 5 * 60 * 1000) return res.json({ ok:false, msg:"OTP expired. Please request a new one." });
  if (data.otp !== otp) return res.json({ ok:false, msg:"Wrong OTP" });
  users[email] = { name: data.name, pass: data.pass };
  delete otps[email];
  res.json({ ok:true, msg:"Account created. Now please login." });
});

app.post("/login", (req, res) => {
  const { email, password } = req.body;
  const u = users[email];
  if (!u || u.pass !== hash(password || "")) return res.json({ ok:false, msg:"Wrong email or password" });
  res.json({ ok:true, msg:"Welcome " + u.name });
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
<button id="mainBtn" onclick="sendOtp()">Send OTP</button>
<div id="otpBox" style="display:none">
<input id="otp" placeholder="Enter 6-digit OTP">
<button onclick="verifyOtp()">Verify OTP</button>
</div>
<p id="msg"></p>
<p id="switch">Already have an account? <a onclick="showLogin()">Login</a></p>
</div>
<script>
let mode="signup";
const v=id=>document.getElementById(id).value.trim();
const say=t=>document.getElementById("msg").innerText=t;
async function post(url,data){
  const r=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)});
  return r.json();
}
async function sendOtp(){
  if(mode==="login"){
    const d=await post("/login",{email:v("email"),password:v("password")});
    say(d.msg); return;
  }
  say("Sending OTP, please wait...");
  const d=await post("/send-otp",{name:v("name"),email:v("email"),password:v("password")});
  say(d.msg);
  if(d.ok) document.getElementById("otpBox").style.display="block";
}
async function verifyOtp(){
  const d=await post("/verify-otp",{email:v("email"),otp:v("otp")});
  say(d.msg);
  if(d.ok) showLogin();
}
function showLogin(){
  mode="login";
  document.getElementById("title").innerText="Login";
  document.getElementById("name").style.display="none";
  document.getElementById("otpBox").style.display="none";
  document.getElementById("mainBtn").innerText="Login";
  document.getElementById("switch").innerHTML='New user? <a onclick="location.reload()">Create Account</a>';
}
</script></body></html>`));

app.listen(process.env.PORT || 3000, () => console.log("Server is running"));
