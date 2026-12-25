require('dotenv').config();
const express = require('express');
const nodemailer = require('nodemailer');
const crypto = require('crypto');
const path = require('path');

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: { user: process.env.EMAIL_USER, pass: process.env.EMAIL_PASS }
});

const otpStore = new Map();
const verifiedEmails = new Set();
const users = []; // abhi ke liye memory me, baad me database jodenge

app.post('/send-otp', async (req, res) => {
  const email = (req.body.email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return res.json({ ok: false, msg: 'Sahi email likho' });
  if (users.some(u => u.email === email))
    return res.json({ ok: false, msg: 'Ye email pehle se registered hai' });

  const otp = Math.floor(100000 + Math.random() * 900000).toString();
  otpStore.set(email, { otp, expiry: Date.now() + 5 * 60 * 1000, tries: 0 });

  try {
    await transporter.sendMail({
      from: process.env.EMAIL_USER,
      to: email,
      subject: 'Your OTP Code',
      text: `Your OTP is ${otp}. It is valid for 5 minutes. Do not share it with anyone.`
    });
    res.json({ ok: true, msg: 'OTP email pr bhej diya, inbox check karo' });
  } catch (e) {
    console.log(e);
    res.json({ ok: false, msg: 'OTP nahi gaya, Gmail App Password check karo' });
  }
});

app.post('/verify-otp', (req, res) => {
  const email = (req.body.email || '').trim().toLowerCase();
  const otp = (req.body.otp || '').trim();
  const data = otpStore.get(email);

  if (!data) return res.json({ ok: false, msg: 'Pehle OTP bhejo' });
  if (Date.now() > data.expiry) return res.json({ ok: false, msg: 'OTP expire ho gaya, naya bhejo' });
  if (++data.tries > 5) { otpStore.delete(email); return res.json({ ok: false, msg: 'Bahut baar galat dala, naya OTP bhejo' }); }
  if (data.otp !== otp) return res.json({ ok: false, msg: 'Galat OTP hai' });

  otpStore.delete(email);
  verifiedEmails.add(email);
  res.json({ ok: true, msg: 'Email verify ho gaya, ab Register dabao' });
});

app.post('/register', (req, res) => {
  const { name, mobile, password, confirmPassword } = req.body;
  const email = (req.body.email || '').trim().toLowerCase();

  if (!verifiedEmails.has(email))
    return res.json({ ok: false, msg: 'Pehle email OTP verify karo' });
  if (!name || !/^[6-9]\d{9}$/.test(mobile || ''))
    return res.json({ ok: false, msg: 'Naam aur sahi 10 digit mobile likho' });
  if (!password || password.length < 6)
    return res.json({ ok: false, msg: 'Password kam se kam 6 akshar ka rakho' });
  if (password !== confirmPassword)
    return res.json({ ok: false, msg: 'Dono password ek jaise nahi hai' });
  if (users.some(u => u.email === email))
    return res.json({ ok: false, msg: 'Ye email pehle se registered hai' });

  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  users.push({ name, email, mobile, salt, hash });
  verifiedEmails.delete(email);

  res.json({ ok: true, msg: 'Registration ho gaya' });
});

app.listen(3000, () => console.log('Server chal gaya: http://localhost:3000/register.html'));
