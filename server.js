const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const { Pool } = require('pg');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const app = express();
const server = http.createServer(app);
const io = new Server(server);
const PORT = process.env.PORT || 3000;

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

const pool = process.env.DATABASE_URL
  ? new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } })
  : new Pool({ user: 'postgres', host: 'localhost', database: 'postgres', password: '1234', port: 5432 });
if(!fs.existsSync('uploads')) fs.mkdirSync('uploads');
const storage = multer.diskStorage({ destination: 'uploads/', filename: (req,file,cb)=>{ cb(null, Date.now()+'-'+file.originalname) } });
const upload = multer({ storage });
app.use('/uploads', express.static(path.join(__dirname,'uploads')));
app.use(express.urlencoded({ extended: true }));
app.use(express.json());
let wrongCount = 0; let lockUntil = 0; const LOCK_SECONDS = 30;

async function createTables(){
  try{
    await pool.query(`CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      first_name VARCHAR(100),
      last_name VARCHAR(100),
      email_id VARCHAR(150),
      mo_number VARCHAR(20),
      password VARCHAR(100),
      department VARCHAR(100)
    )`);
    await pool.query(`CREATE TABLE IF NOT EXISTS meeting_table (
      id SERIAL PRIMARY KEY,
      title VARCHAR(255),
      description TEXT,
      agenda TEXT,
      meeting_date DATE,
      meeting_time VARCHAR(20),
      type VARCHAR(50),
      location TEXT,
      link TEXT,
      emails TEXT,
      reminder VARCHAR(50),
      priority VARCHAR(50),
      host_id INTEGER,
      created_by INTEGER
    )`);
    await pool.query(`CREATE TABLE IF NOT EXISTS private_messages (
      id SERIAL PRIMARY KEY,
      sender_name VARCHAR(100),
      receiver_name VARCHAR(100),
      message_text TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`);
    console.log('All tables ready');
  }catch(e){ console.log(e); }
}
createTables();

app.get('/', (req, res) => {
  res.send(`<!DOCTYPE html><html><head><title>AI Meeting</title><style>*{margin:0;padding:0;box-sizing:border-box;font-family:'Segoe UI',sans-serif}body{background:#f4f5ff;color:#333}.navbar{background:linear-gradient(135deg,#667eea,#764ba2);padding:16px 40px;display:flex;justify-content:space-between;align-items:center;color:white}.navbar a{color:white;text-decoration:none;margin-left:20px;font-size:14px;font-weight:600}.hero{text-align:center;padding:60px 20px 40px}.hero h1{font-size:36px}.hero h1 span{background:linear-gradient(135deg,#667eea,#764ba2);-webkit-background-clip:text;-webkit-text-fill-color:transparent}.hero p{color:#666;margin-top:12px;font-size:16px}.buttons{margin-top:28px;display:flex;gap:12px;justify-content:center;flex-wrap:wrap}.btn{padding:13px 28px;border-radius:30px;text-decoration:none;font-weight:bold;font-size:15px}.btn-purple{background:linear-gradient(135deg,#667eea,#764ba2);color:white}.btn-white{background:white;color:#667eea;border:1.5px solid #ddd}.btn-green{background:#22c55e;color:white}.cards{display:flex;gap:18px;justify-content:center;flex-wrap:wrap;padding:30px 20px 50px}.card{background:white;width:260px;padding:24px;border-radius:18px;box-shadow:0 10px 25px rgba(0,0,0,0.08);text-align:center}.card p{font-size:13px;color:#777;line-height:1.5}</style></head><body><div class="navbar"><b>AI Meeting System</b><div><a href="/">Home</a><a href="/login">Login</a><a href="/register">Register</a></div></div><div class="hero"><h1>AI-Based Meeting<br><span>Management System</span></h1><p>Manage Your Meetings Easily Online - Smart, Fast and Secure</p><div class="buttons"><a class="btn btn-purple" href="/register">Get Started - Register</a><a class="btn btn-white" href="/login">Login</a><a class="btn btn-green" href="/join">Join Online Meeting</a></div></div><div class="cards"><div class="card"><h3>Schedule Meeting</h3><p>Schedule your meeting easily and send invites to everyone.</p></div><div class="card"><h3>AI Summary</h3><p>Get automatic summary and notes from AI after your meeting.</p></div><div class="card"><h3>Online Meeting</h3><p>Join online meeting from anywhere with just one click.</p></div></div></body></html>`);
});
app.get('/login', (req, res) => {
  res.send(`<!DOCTYPE html><html><head><title>Login</title><style>*{margin:0;padding:0;box-sizing:border-box;font-family:'Segoe UI',sans-serif}body{height:100vh;display:flex;justify-content:center;align-items:center;background:linear-gradient(135deg,#667eea,#764ba2)}.card{background:white;width:380px;padding:35px 30px;border-radius:20px;text-align:center}label{display:block;text-align:left;font-size:13px;font-weight:600;margin:12px 0 5px}input{width:100%;padding:12px;border:1.5px solid #ddd;border-radius:10px;outline:none}.btn-row{display:flex;gap:10px;margin-top:22px}.login-btn{flex:2;padding:12px;border:none;border-radius:10px;background:linear-gradient(135deg,#667eea,#764ba2);color:white;font-weight:bold;cursor:pointer}.clear-btn{flex:1;padding:12px;border:1.5px solid #ddd;border-radius:10px;background:white;cursor:pointer}.links{margin-top:20px;font-size:13px}.links a{color:#667eea;text-decoration:none;display:block;margin-top:8px;font-weight:600}</style></head><body><div class="card"><h1>AI Meeting Management</h1><p>Welcome back! Please Login</p><form action="/login" method="POST"><label>Mobile Number</label><input type="text" name="username" placeholder="Enter Mobile Number" required><label>Password</label><input type="password" name="password" placeholder="Enter Password" required><div class="btn-row"><button class="login-btn" type="submit">Login</button><button class="clear-btn" type="reset">Clear</button></div></form><div class="links"><a href="/register">Create New Account</a><a href="/">Back to Home</a></div></div></body></html>`);
});
app.post('/login', async (req, res) => {
  const loginId = (req.body.username || req.body.email || '').trim(); const password = (req.body.password || '').trim();
  if (Date.now() < lockUntil) { let remaining = Math.ceil((lockUntil - Date.now()) / 1000); return res.send(`<h1>Account Locked!</h1><p>Please try again in <span id="sec">${remaining}</span> seconds.</p><script>let s=${remaining};setInterval(()=>{s--;document.getElementById('sec').innerText=s;if(s<=0) window.location.href="/login";},1000);</script>`); }
  try { const result = await pool.query(`SELECT * FROM users WHERE (email_id = $1 OR mo_number = $1) AND password = $2`, [loginId, password]); if (result.rows.length > 0) { wrongCount = 0; res.redirect('/dashboard'); } else { wrongCount++; if (wrongCount >= 2) { wrongCount = 0; lockUntil = Date.now() + LOCK_SECONDS * 1000; res.send(`<h1>Wrong Password Entered 2 Times!</h1><p>Please wait <span id="sec">${LOCK_SECONDS}</span> seconds...</p><a href="/register"><button>Register Now</button></a><script>let s=${LOCK_SECONDS};setInterval(()=>{s--;document.getElementById('sec').innerText=s;if(s<=0) window.location.href="/login";},1000);</script>`); } else { res.send(`<h2>Incorrect Username or Password!</h2><p>1st attempt failed. 1 chance remaining.</p><a href="/login">Try Again</a>`); } } } catch (err) { console.log(err); res.send("Error: " + err.message); }
});
app.get('/register', (req, res) => {
  res.send(`<!DOCTYPE html><html><head><title>Register</title><style>*{margin:0;padding:0;box-sizing:border-box;font-family:'Segoe UI',sans-serif}body{min-height:100vh;display:flex;justify-content:center;align-items:center;background:linear-gradient(135deg,#667eea,#764ba2);padding:20px 0}.card{background:white;width:420px;padding:30px;border-radius:20px}label{display:block;font-size:13px;font-weight:600;margin:10px 0 4px}input,select{width:100%;padding:11px;border:1.5px solid #ddd;border-radius:10px;outline:none}.row{display:flex;gap:10px}.row>div{flex:1}.btn-row{display:flex;gap:10px;margin-top:22px}.reg-btn{flex:2;padding:12px;border:none;border-radius:10px;background:linear-gradient(135deg,#667eea,#764ba2);color:white;font-weight:bold;cursor:pointer}.clear-btn{flex:1;padding:12px;border:1.5px solid #ddd;border-radius:10px;background:white;cursor:pointer}.links{margin-top:18px;text-align:center;font-size:13px}.links a{color:#667eea;text-decoration:none;font-weight:600}</style></head><body><div class="card"><h1 style="text-align:center">AI Meeting Management</h1><p style="text-align:center;color:#888;font-size:13px;margin:5px 0 20px">Create Your Account</p><form action="/register" method="POST"><label>Full Name</label><input type="text" name="name" placeholder="Enter Full Name" required><label>Email</label><input type="email" name="email" placeholder="Enter Email" required><label>Mobile Number</label><input type="text" name="mobile" placeholder="Enter 10 Digit Mobile Number" required><div class="row"><div><label>Gender</label><select name="gender"><option value="">Select Gender</option><option>Male</option><option>Female</option><option>Other</option></select></div><div><label>Date of Birth</label><input type="date" name="dob"></div></div><label>Username</label><input type="text" name="username" placeholder="Create Username" required><label>Password</label><input type="password" name="password" placeholder="Create Password" required><label>Confirm Password</label><input type="password" name="confirm_password" placeholder="Confirm Password" required><label>Department</label><select name="department" required><option value="">Select Department</option><option>IT</option><option>HR</option><option>Finance</option><option>Marketing</option><option>Other</option></select><div class="btn-row"><button class="reg-btn" type="submit">Register</button><button class="clear-btn" type="reset">Clear</button></div></form><div class="links">Already have an account? <a href="/login">Login Here</a><br><a href="/" style="display:block;margin-top:8px">Back to Home</a></div></div></body></html>`);
});
app.post('/register', async (req, res) => {
  const name = (req.body.name || '').trim(); const email = (req.body.email || '').trim(); const mobile = (req.body.mobile || '').trim(); const password = (req.body.password || '').trim(); const confirmPassword = (req.body.confirm_password || req.body.confirmPassword || '').trim(); const department = (req.body.department || '').trim();
  if (password !== confirmPassword) { return res.send('Password does not match! <a href="/register">Go Back</a>'); }
  const parts = name.split(' '); const first_name = parts[0] || ''; const last_name = parts.slice(1).join(' ') || '';
  try { await pool.query(`INSERT INTO users (first_name, last_name, email_id, mo_number, password, department) VALUES ($1,$2,$3,$4,$5,$6)`, [first_name, last_name, email, mobile, password, department]); res.send(`<h1>Registration Successful!</h1><p>Welcome ${name}</p><a href="/login">Go to Login</a>`); } catch (err) { console.log(err); res.send("Error: " + err.message + ' <a href="/register">Go Back</a>'); }
});
app.get('/api/meetings', async (req, res) => { try { const result = await pool.query(`SELECT * FROM meeting_table ORDER BY id DESC`); const rows = result.rows.map(r => ({ id: r.id, title: r.title, date: r.meeting_date ? new Date(r.meeting_date).toISOString().slice(0,10) : '', time: r.meeting_time || '', type: r.type || 'Online', link: r.link || '', location: r.location || '', emails: r.emails || '', reminder: r.reminder || '', agenda: r.agenda || '', priority: r.priority || '', description: r.description || '' })); res.json(rows); } catch (err) { console.log(err); res.status(500).json({ error: err.message }); } });
app.post('/api/meetings', async (req, res) => { try { const { title, date, time, type, link, location, emails, reminder, agenda, priority, description } = req.body; const result = await pool.query(`INSERT INTO meeting_table (title, description, agenda, meeting_date, meeting_time, type, location, link, emails, reminder, priority) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`, [title, description || '', agenda || '', date || null, time || null, type || 'Online', location || '', link || '', emails || '', reminder || '', priority || '']); res.json({ success: true, meeting: result.rows[0] }); } catch (err) { console.log(err); res.status(500).json({ error: err.message }); } });
app.put('/api/meetings/:id', async (req, res) => { try { const { title, date, time, type, link, location, emails, reminder, agenda, priority, description } = req.body; await pool.query(`UPDATE meeting_table SET title=$1, description=$2, agenda=$3, meeting_date=$4, meeting_time=$5, type=$6, location=$7, link=$8, emails=$9, reminder=$10, priority=$11 WHERE id=$12`, [title, description||'', agenda||'', date||null, time||null, type||'Online', location||'', link||'', emails||'', reminder||'', priority||'', req.params.id]); res.json({ success: true }); } catch(e){ res.status(500).json({ error: e.message }); } });
app.delete('/api/meetings/:id', async (req, res) => { try { await pool.query(`DELETE FROM meeting_table WHERE id = $1`, [req.params.id]); res.json({ success: true }); } catch (err) { console.log(err); res.status(500).json({ error: err.message }); } });

// ===== USER TO USER CHAT API =====
app.get('/api/users', async (req,res)=>{
  try{
    const r = await pool.query(`SELECT id, first_name, last_name, email_id, department FROM users ORDER BY id ASC`);
    const users = r.rows.map(u=>({ id: u.id, name: ((u.first_name||'') + ' ' + (u.last_name||'')).trim(), email: u.email_id, department: u.department }));
    res.json(users);
  }catch(e){ console.log(e); res.status(500).json({error:e.message}); }
});

// ===== USER EDIT API =====
app.put('/api/users/:id', async (req,res)=>{
  try{
    const newName = (req.body.name || '').trim();
    if(!newName) return res.status(400).json({error:'name required'});
    const old = await pool.query(`SELECT first_name, last_name FROM users WHERE id=$1`, [req.params.id]);
    if(old.rows.length===0) return res.status(404).json({error:'user not found'});
    const oldName = ((old.rows[0].first_name||'') + ' ' + (old.rows[0].last_name||'')).trim();
    const parts = newName.split(' ');
    const first_name = parts[0] || '';
    const last_name = parts.slice(1).join(' ') || '';
    await pool.query(`UPDATE users SET first_name=$1, last_name=$2 WHERE id=$3`, [first_name, last_name, req.params.id]);
    await pool.query(`UPDATE private_messages SET sender_name=$1 WHERE LOWER(sender_name)=LOWER($2)`, [newName, oldName]);
    await pool.query(`UPDATE private_messages SET receiver_name=$1 WHERE LOWER(receiver_name)=LOWER($2)`, [newName, oldName]);
    io.emit('userEdited', { oldName: oldName, newName: newName });
    res.json({success:true, oldName: oldName, newName: newName});
  }catch(e){ console.log(e); res.status(500).json({error:e.message}); }
});

// ===== USER DELETE API =====
app.delete('/api/users/:id', async (req,res)=>{
  try{
    const old = await pool.query(`SELECT first_name, last_name FROM users WHERE id=$1`, [req.params.id]);
    if(old.rows.length===0) return res.status(404).json({error:'user not found'});
    const oldName = ((old.rows[0].first_name||'') + ' ' + (old.rows[0].last_name||'')).trim();
    await pool.query(`DELETE FROM private_messages WHERE LOWER(sender_name)=LOWER($1) OR LOWER(receiver_name)=LOWER($1)`, [oldName]);
    const links = await pool.query(`
      SELECT tc.table_name, kcu.column_name
      FROM information_schema.table_constraints tc
      JOIN information_schema.key_column_usage kcu
        ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
      JOIN information_schema.constraint_column_usage ccu
        ON ccu.constraint_name = tc.constraint_name
      WHERE tc.constraint_type = 'FOREIGN KEY'
        AND ccu.table_name = 'users'
        AND tc.table_name <> 'users'`);
    for(const row of links.rows){
      const table = '"' + row.table_name.replace(/"/g,'""') + '"';
      const column = '"' + row.column_name.replace(/"/g,'""') + '"';
      try{
        await pool.query(`UPDATE ${table} SET ${column}=NULL WHERE ${column}=$1`, [req.params.id]);
      }catch(e){
        await pool.query(`DELETE FROM ${table} WHERE ${column}=$1`, [req.params.id]);
      }
    }
    await pool.query(`DELETE FROM users WHERE id=$1`, [req.params.id]);
    io.emit('userDeleted', { name: oldName });
    res.json({success:true, name: oldName});
  }catch(e){ console.log(e); res.status(500).json({error:e.message}); }
});

app.get('/api/private-messages', async (req,res)=>{
  try{
    const me = (req.query.me || '').trim();
    const other = (req.query.other || '').trim();
    if(!me || !other) return res.json([]);
    const r = await pool.query(
      `SELECT * FROM private_messages
       WHERE (LOWER(sender_name)=LOWER($1) AND LOWER(receiver_name)=LOWER($2))
          OR (LOWER(sender_name)=LOWER($2) AND LOWER(receiver_name)=LOWER($1))
       ORDER BY id ASC`, [me, other]);
    res.json(r.rows);
  }catch(e){ console.log(e); res.status(500).json({error:e.message}); }
});
app.post('/api/private-messages', async (req,res)=>{
  try{
    const sender_name = (req.body.sender_name || '').trim();
    const receiver_name = (req.body.receiver_name || '').trim();
    const message_text = (req.body.message_text || '').trim();
    if(!sender_name || !receiver_name || !message_text) return res.status(400).json({error:'sender, receiver and message required'});
    const r = await pool.query(
      `INSERT INTO private_messages (sender_name, receiver_name, message_text) VALUES ($1,$2,$3) RETURNING *`,
      [sender_name, receiver_name, message_text]);
    const msg = r.rows[0];
    io.to('user_' + receiver_name.toLowerCase()).emit('newPrivateMessage', msg);
    io.to('user_' + sender_name.toLowerCase()).emit('newPrivateMessage', msg);
    res.json({success:true, message:msg});
  }catch(e){ console.log(e); res.status(500).json({error:e.message}); }
});

// ===== MESSAGE EDIT API =====
app.put('/api/private-messages/:id', async (req,res)=>{
  try{
    const message_text = (req.body.message_text || '').trim();
    const sender_name = (req.body.sender_name || '').trim();
    if(!message_text) return res.status(400).json({error:'message required'});
    const r = await pool.query(
      `UPDATE private_messages SET message_text=$1 WHERE id=$2 AND LOWER(sender_name)=LOWER($3) RETURNING *`,
      [message_text, req.params.id, sender_name]);
    if(r.rows.length===0) return res.status(404).json({error:'message not found or not your message'});
    const msg = r.rows[0];
    io.to('user_' + msg.receiver_name.toLowerCase()).emit('newPrivateMessage', msg);
    io.to('user_' + msg.sender_name.toLowerCase()).emit('newPrivateMessage', msg);
    res.json({success:true, message:msg});
  }catch(e){ console.log(e); res.status(500).json({error:e.message}); }
});

// ===== MESSAGE DELETE API =====
app.delete('/api/private-messages/:id', async (req,res)=>{
  try{
    const sender_name = (req.body.sender_name || req.query.sender_name || '').trim();
    const old = await pool.query(`SELECT * FROM private_messages WHERE id=$1`, [req.params.id]);
    if(old.rows.length===0) return res.status(404).json({error:'message not found'});
    const msg = old.rows[0];
    if(sender_name && msg.sender_name.toLowerCase() !== sender_name.toLowerCase()){
      return res.status(403).json({error:'not your message'});
    }
    await pool.query(`DELETE FROM private_messages WHERE id=$1`, [req.params.id]);
    io.to('user_' + msg.receiver_name.toLowerCase()).emit('newPrivateMessage', msg);
    io.to('user_' + msg.sender_name.toLowerCase()).emit('newPrivateMessage', msg);
    res.json({success:true});
  }catch(e){ console.log(e); res.status(500).json({error:e.message}); }
});

io.on('connection', (socket) => {
  socket.on('joinUser', (name) => { if(name) socket.join('user_' + String(name).trim().toLowerCase()); });
});

app.get('/dashboard', (req, res) => {
  res.render('dashboard');
});
app.get('/logout', (req, res) => { res.redirect('/login'); });
app.get('/join', (req, res) => { res.send(`<h1>Join Online Meeting</h1><p>Meeting link will come here.</p><a href="/">Back to Home</a>`); });
server.listen(PORT, () => { console.log(`Server running on port ${PORT}`); });
