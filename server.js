require('dotenv').config();
const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const { Pool } = require('pg');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(session({ secret: 'ai-meeting-secret', resave: false, saveUninitialized: false }));
app.use(express.static(path.join(__dirname, 'public')));

const db = new Pool({ connectionString: process.env.DATABASE_URL });

async function setupDB() {
  await db.query(`CREATE TABLE IF NOT EXISTS users(
    id SERIAL PRIMARY KEY, first_name VARCHAR(100), middle_name VARCHAR(100),
    last_name VARCHAR(100), mo_number VARCHAR(15), email_id VARCHAR(150),
    depart VARCHAR(100), password VARCHAR(255),
    created_at TIMESTAMP DEFAULT NOW(), updated_at TIMESTAMP DEFAULT NOW(),
    department VARCHAR(100), gender VARCHAR(20), dob DATE, username VARCHAR(100))`);
  await db.query(`ALTER TABLE users
    ADD COLUMN IF NOT EXISTS gender VARCHAR(20),
    ADD COLUMN IF NOT EXISTS dob DATE,
    ADD COLUMN IF NOT EXISTS username VARCHAR(100),
    ADD COLUMN IF NOT EXISTS department VARCHAR(100)`);
  await db.query(`CREATE TABLE IF NOT EXISTS meetings(
    id SERIAL PRIMARY KEY, title VARCHAR(255), meeting_date VARCHAR(20),
    meeting_time VARCHAR(20), meeting_type VARCHAR(50), location TEXT,
    agenda TEXT, created_at TIMESTAMP DEFAULT NOW())`);
  await db.query(`ALTER TABLE meetings
    ADD COLUMN IF NOT EXISTS link TEXT,
    ADD COLUMN IF NOT EXISTS emails TEXT,
    ADD COLUMN IF NOT EXISTS reminder VARCHAR(50),
    ADD COLUMN IF NOT EXISTS priority VARCHAR(20),
    ADD COLUMN IF NOT EXISTS description TEXT,
    ADD COLUMN IF NOT EXISTS status VARCHAR(20) DEFAULT 'Pending'`);
  await db.query(`CREATE TABLE IF NOT EXISTS private_messages(
    id SERIAL PRIMARY KEY, sender_name VARCHAR(100), receiver_name VARCHAR(100),
    message_text TEXT, created_at TIMESTAMP DEFAULT NOW())`);
  console.log('Database Connected');
}
setupDB().catch(e => console.log('DB Error:', e.message));

// Pages
app.get('/', (req,res)=> req.session.user ? res.render('dashboard',{user:req.session.user}) : res.redirect('/login'));
app.get('/dashboard', (req,res)=> req.session.user ? res.render('dashboard',{user:req.session.user}) : res.redirect('/login'));
app.get('/login', (req,res)=> res.render('login'));
app.get('/register', (req,res)=> res.render('register'));
app.get('/logout', (req,res)=> req.session.destroy(()=>res.redirect('/login')));

// OTP
const otpStore = {}, verifiedMobiles = new Set();
app.post('/api/send-otp', async (req,res)=>{
  const mobile = String(req.body.mobile||'').trim();
  if(!/^[6-9]\d{9}$/.test(mobile)) return res.json({success:false,error:'Please enter a valid 10 digit mobile number'});
  const exist = await db.query('SELECT id FROM users WHERE mo_number=$1',[mobile]);
  if(exist.rows.length) return res.json({success:false,error:'This mobile number is already registered'});
  const otp = Math.floor(100000+Math.random()*900000).toString();
  otpStore[mobile] = { otp, time: Date.now() };
  try{
    const r = await fetch('https://www.fast2sms.com/dev/bulkV2',{
      method:'POST',
      headers:{ authorization: process.env.FAST2SMS_KEY, 'Content-Type':'application/json' },
      body: JSON.stringify({ route:'otp', variables_values: otp, numbers: mobile })
    });
    const d = await r.json();
    res.json({ success: d.return===true, error: d.message || 'OTP could not be sent' });
  }catch(e){ res.json({success:false,error:'SMS service error'}); }
});
app.post('/api/verify-otp', (req,res)=>{
  const { mobile, otp } = req.body, saved = otpStore[mobile];
  if(!saved) return res.json({success:false,error:'Please send OTP first'});
  if(Date.now()-saved.time > 5*60*1000) return res.json({success:false,error:'OTP expired. Please send again'});
  if(saved.otp !== String(otp).trim()) return res.json({success:false,error:'Invalid OTP'});
  delete otpStore[mobile]; verifiedMobiles.add(mobile);
  res.json({success:true});
});

// Register and Login
app.post('/api/register', async (req,res)=>{
  const {name,email,password,mobile,gender,dob,username,department} = req.body;
  if(!name||!email||!password||!mobile) return res.json({success:false,error:'Please fill all details'});
  if(!verifiedMobiles.has(mobile)) return res.json({success:false,error:'Please verify OTP first'});
  try{
    const hash = await bcrypt.hash(password,10);
    await db.query(
      'INSERT INTO users(first_name,email_id,password,mo_number,gender,dob,username,department) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
      [name,email,hash,mobile,gender||null,dob||null,username||null,department||null]);
    verifiedMobiles.delete(mobile);
    res.json({success:true});
  }catch(e){ console.log(e); res.json({success:false,error:'Email, mobile or username already registered'}); }
});
app.post('/api/login', async (req,res)=>{
  const { email, password } = req.body;
  const result = await db.query('SELECT * FROM users WHERE email_id=$1 OR username=$1',[email]);
  if(!result.rows.length) return res.json({success:false,error:'User not found'});
  const user = result.rows[0];
  const ok = await bcrypt.compare(password, user.password);
  if(!ok) return res.json({success:false,error:'Wrong password'});
  req.session.user = { id:user.id, name:user.first_name, email:user.email_id };
  res.json({success:true});
});

// Users
app.get('/api/users', async (req,res)=>{
  const r = await db.query('SELECT id, first_name AS name, email_id AS email, mo_number AS mobile FROM users');
  res.json(r.rows);
});
app.put('/api/users/:id', async (req,res)=>{
  const old = await db.query('SELECT first_name FROM users WHERE id=$1',[req.params.id]);
  await db.query('UPDATE users SET first_name=$1 WHERE id=$2',[req.body.name,req.params.id]);
  if(old.rows.length){
    await db.query('UPDATE private_messages SET sender_name=$1 WHERE sender_name=$2',[req.body.name,old.rows[0].first_name]);
    await db.query('UPDATE private_messages SET receiver_name=$1 WHERE receiver_name=$2',[req.body.name,old.rows[0].first_name]);
    io.emit('userEdited',{oldName:old.rows[0].first_name,newName:req.body.name});
  }
  res.json({success:true});
});
app.delete('/api/users/:id', async (req,res)=>{
  const old = await db.query('SELECT first_name FROM users WHERE id=$1',[req.params.id]);
  await db.query('DELETE FROM users WHERE id=$1',[req.params.id]);
  if(old.rows.length){
    await db.query('DELETE FROM private_messages WHERE sender_name=$1 OR receiver_name=$1',[old.rows[0].first_name]);
    io.emit('userDeleted',{name:old.rows[0].first_name});
  }
  res.json({success:true});
});

// Meetings
app.get('/api/meetings', async (req,res)=>{
  const r = await db.query(`SELECT id,title,meeting_date AS date,meeting_time AS time,
    meeting_type AS type,link,location,emails,reminder,agenda,priority,description,status
    FROM meetings ORDER BY meeting_date,meeting_time`);
  res.json(r.rows);
});
app.post('/api/meetings', async (req,res)=>{
  const m = req.body;
  try{
    const r = await db.query(
      `INSERT INTO meetings(title,meeting_date,meeting_time,meeting_type,link,location,emails,reminder,agenda,priority,description,status)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
      [m.title,m.date,m.time,m.type,m.link,m.location,m.emails,m.reminder,m.agenda,m.priority,m.description,m.status||'Pending']);
    res.json({success:true,meeting:{id:r.rows[0].id,...m}});
  }catch(e){ res.json({success:false,error:e.message}); }
});
app.put('/api/meetings/:id', async (req,res)=>{
  const m = req.body;
  await db.query(
    `UPDATE meetings SET title=$1,meeting_date=$2,meeting_time=$3,meeting_type=$4,link=$5,location=$6,
     emails=$7,reminder=$8,agenda=$9,priority=$10,description=$11 WHERE id=$12`,
    [m.title,m.date,m.time,m.type,m.link,m.location,m.emails,m.reminder,m.agenda,m.priority,m.description,req.params.id]);
  res.json({success:true});
});
app.delete('/api/meetings/:id', async (req,res)=>{
  await db.query('DELETE FROM meetings WHERE id=$1',[req.params.id]);
  res.json({success:true});
});

// Private Chat
app.get('/api/private-messages', async (req,res)=>{
  const { me, other } = req.query;
  const r = await db.query(
    `SELECT * FROM private_messages
     WHERE (sender_name=$1 AND receiver_name=$2) OR (sender_name=$2 AND receiver_name=$1) ORDER BY id`,
    [me,other]);
  res.json(r.rows);
});
app.post('/api/private-messages', async (req,res)=>{
  const { sender_name, receiver_name, message_text } = req.body;
  const r = await db.query(
    'INSERT INTO private_messages(sender_name,receiver_name,message_text) VALUES($1,$2,$3) RETURNING *',
    [sender_name,receiver_name,message_text]);
  const msg = r.rows[0];
  io.to(sender_name).emit('newPrivateMessage',msg);
  io.to(receiver_name).emit('newPrivateMessage',msg);
  res.json({success:true,message:msg});
});
app.put('/api/private-messages/:id', async (req,res)=>{
  await db.query('UPDATE private_messages SET message_text=$1 WHERE id=$2 AND sender_name=$3',
    [req.body.message_text,req.params.id,req.body.sender_name]);
  res.json({success:true});
});
app.delete('/api/private-messages/:id', async (req,res)=>{
  await db.query('DELETE FROM private_messages WHERE id=$1 AND sender_name=$2',
    [req.params.id,req.query.sender_name]);
  res.json({success:true});
});

io.on('connection', socket=>{
  socket.on('joinUser', name=>{ if(name) socket.join(name); });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, ()=> console.log('Server running on port '+PORT));
