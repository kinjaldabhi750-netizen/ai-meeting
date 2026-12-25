require('dotenv').config();
const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const mysql = require('mysql2/promise');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(session({ secret: 'ai-meeting-secret', resave: false, saveUninitialized: false }));
app.use(express.static(path.join(__dirname, 'public')));

let db;
async function connectDB() {
  db = await mysql.createPool({
    host: process.env.DB_HOST, user: process.env.DB_USER,
    password: process.env.DB_PASSWORD, database: process.env.DB_NAME
  });
  await db.query(`CREATE TABLE IF NOT EXISTS users(
    id INT AUTO_INCREMENT PRIMARY KEY, name VARCHAR(100), email VARCHAR(150) UNIQUE,
    password VARCHAR(255), mobile VARCHAR(15) UNIQUE)`);
  await db.query(`CREATE TABLE IF NOT EXISTS meetings(
    id INT AUTO_INCREMENT PRIMARY KEY, title VARCHAR(255), date VARCHAR(20), time VARCHAR(20),
    type VARCHAR(50), link TEXT, location TEXT, emails TEXT, reminder VARCHAR(50),
    agenda TEXT, priority VARCHAR(20), description TEXT, status VARCHAR(20) DEFAULT 'Pending')`);
  await db.query(`CREATE TABLE IF NOT EXISTS private_messages(
    id INT AUTO_INCREMENT PRIMARY KEY, sender_name VARCHAR(100), receiver_name VARCHAR(100),
    message_text TEXT, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`);
  console.log('Database Connected');
}
connectDB();

// Pages
app.get('/', (req,res)=> req.session.user ? res.sendFile(path.join(__dirname,'public','index.html')) : res.redirect('/login'));
app.get('/login', (req,res)=> res.sendFile(path.join(__dirname,'public','login.html')));
app.get('/register', (req,res)=> res.sendFile(path.join(__dirname,'public','register.html')));
app.get('/logout', (req,res)=>{ req.session.destroy(()=>res.redirect('/login')); });

// OTP
const otpStore = {}, verifiedMobiles = new Set();
app.post('/api/send-otp', async (req,res)=>{
  const mobile = String(req.body.mobile||'').trim();
  if(!/^[6-9]\d{9}$/.test(mobile)) return res.json({success:false,error:'Please enter a valid 10 digit mobile number'});
  const [exist] = await db.query('SELECT id FROM users WHERE mobile=?',[mobile]);
  if(exist.length) return res.json({success:false,error:'This mobile number is already registered'});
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
  const { name, email, password, mobile } = req.body;
  if(!name||!email||!password||!mobile) return res.json({success:false,error:'Please fill all details'});
  if(!verifiedMobiles.has(mobile)) return res.json({success:false,error:'Please verify OTP first'});
  try{
    const hash = await bcrypt.hash(password,10);
    await db.query('INSERT INTO users(name,email,password,mobile) VALUES(?,?,?,?)',[name,email,hash,mobile]);
    verifiedMobiles.delete(mobile);
    res.json({success:true});
  }catch(e){ res.json({success:false,error:'Email or mobile already registered'}); }
});
app.post('/api/login', async (req,res)=>{
  const { email, password } = req.body;
  const [rows] = await db.query('SELECT * FROM users WHERE email=?',[email]);
  if(!rows.length) return res.json({success:false,error:'User not found'});
  const ok = await bcrypt.compare(password, rows[0].password);
  if(!ok) return res.json({success:false,error:'Wrong password'});
  req.session.user = { id:rows[0].id, name:rows[0].name, email:rows[0].email };
  res.json({success:true});
});

// Users
app.get('/api/users', async (req,res)=>{
  const [rows] = await db.query('SELECT id,name,email,mobile FROM users');
  res.json(rows);
});
app.put('/api/users/:id', async (req,res)=>{
  const [old] = await db.query('SELECT name FROM users WHERE id=?',[req.params.id]);
  await db.query('UPDATE users SET name=? WHERE id=?',[req.body.name,req.params.id]);
  if(old.length){
    await db.query('UPDATE private_messages SET sender_name=? WHERE sender_name=?',[req.body.name,old[0].name]);
    await db.query('UPDATE private_messages SET receiver_name=? WHERE receiver_name=?',[req.body.name,old[0].name]);
    io.emit('userEdited',{oldName:old[0].name,newName:req.body.name});
  }
  res.json({success:true});
});
app.delete('/api/users/:id', async (req,res)=>{
  const [old] = await db.query('SELECT name FROM users WHERE id=?',[req.params.id]);
  await db.query('DELETE FROM users WHERE id=?',[req.params.id]);
  if(old.length){
    await db.query('DELETE FROM private_messages WHERE sender_name=? OR receiver_name=?',[old[0].name,old[0].name]);
    io.emit('userDeleted',{name:old[0].name});
  }
  res.json({success:true});
});

// Meetings
app.get('/api/meetings', async (req,res)=>{
  const [rows] = await db.query('SELECT * FROM meetings ORDER BY date,time');
  res.json(rows);
});
app.post('/api/meetings', async (req,res)=>{
  const m=req.body;
  try{
    const [r]=await db.query('INSERT INTO meetings(title,date,time,type,link,location,emails,reminder,agenda,priority,description,status) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
    [m.title,m.date,m.time,m.type,m.link,m.location,m.emails,m.reminder,m.agenda,m.priority,m.description,m.status||'Pending']);
    res.json({success:true,meeting:{id:r.insertId,...m}});
  }catch(e){ res.json({success:false,error:e.message}); }
});
app.put('/api/meetings/:id', async (req,res)=>{
  const m=req.body;
  await db.query('UPDATE meetings SET title=?,date=?,time=?,type=?,link=?,location=?,emails=?,reminder=?,agenda=?,priority=?,description=? WHERE id=?',
  [m.title,m.date,m.time,m.type,m.link,m.location,m.emails,m.reminder,m.agenda,m.priority,m.description,req.params.id]);
  res.json({success:true});
});
app.delete('/api/meetings/:id', async (req,res)=>{
  await db.query('DELETE FROM meetings WHERE id=?',[req.params.id]);
  res.json({success:true});
});

// Private Chat
app.get('/api/private-messages', async (req,res)=>{
  const { me, other } = req.query;
  const [rows]=await db.query(
    'SELECT * FROM private_messages WHERE (sender_name=? AND receiver_name=?) OR (sender_name=? AND receiver_name=?) ORDER BY id',
    [me,other,other,me]);
  res.json(rows);
});
app.post('/api/private-messages', async (req,res)=>{
  const { sender_name, receiver_name, message_text } = req.body;
  const [r]=await db.query('INSERT INTO private_messages(sender_name,receiver_name,message_text) VALUES(?,?,?)',
    [sender_name,receiver_name,message_text]);
  const msg={id:r.insertId,sender_name,receiver_name,message_text,created_at:new Date()};
  io.to(sender_name).emit('newPrivateMessage',msg);
  io.to(receiver_name).emit('newPrivateMessage',msg);
  res.json({success:true,message:msg});
});
app.put('/api/private-messages/:id', async (req,res)=>{
  await db.query('UPDATE private_messages SET message_text=? WHERE id=? AND sender_name=?',
    [req.body.message_text,req.params.id,req.body.sender_name]);
  res.json({success:true});
});
app.delete('/api/private-messages/:id', async (req,res)=>{
  await db.query('DELETE FROM private_messages WHERE id=? AND sender_name=?',
    [req.params.id,req.query.sender_name]);
  res.json({success:true});
});

// Socket
io.on('connection', socket=>{
  socket.on('joinUser', name=>{ if(name) socket.join(name); });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, ()=> console.log('Server running on http://localhost:'+PORT));
