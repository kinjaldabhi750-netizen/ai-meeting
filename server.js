Ye lo pura code. Is baar pehli line alag alag chhoti line me likhi hai taaki copy me chhute nahi. Copy karte time sabse upar wali *const express* wali line se shuru karna:
const express=require("express");
const crypto=require("crypto");
const {Pool}=require("pg");
const app=express();
app.use(express.json({limit:"10mb"}));
const pool=new Pool({connectionString:process.env.DATABASE_URL,ssl:{rejectUnauthorized:false}});
async function initDB(){
await pool.query(`CREATE TABLE IF NOT EXISTS app_users(id SERIAL PRIMARY KEY,name TEXT,email TEXT UNIQUE,password TEXT)`);
await pool.query(`ALTER TABLE app_users ADD COLUMN IF NOT EXISTS name TEXT,ADD COLUMN IF NOT EXISTS email TEXT,ADD COLUMN IF NOT EXISTS password TEXT,ADD COLUMN IF NOT EXISTS photo TEXT,ADD COLUMN IF NOT EXISTS last_seen TIMESTAMP,ADD COLUMN IF NOT EXISTS typing_to TEXT,ADD COLUMN IF NOT EXISTS typing_at TIMESTAMP,ADD COLUMN IF NOT EXISTS hide_last_seen BOOLEAN DEFAULT FALSE`);
await pool.query(`CREATE TABLE IF NOT EXISTS messages(id SERIAL PRIMARY KEY,sender TEXT,receiver TEXT,text TEXT,created_at TIMESTAMP DEFAULT NOW())`);
await pool.query(`ALTER TABLE messages ADD COLUMN IF NOT EXISTS sender TEXT,ADD COLUMN IF NOT EXISTS receiver TEXT,ADD COLUMN IF NOT EXISTS text TEXT,ADD COLUMN IF NOT EXISTS created_at TIMESTAMP DEFAULT NOW(),ADD COLUMN IF NOT EXISTS seen BOOLEAN DEFAULT FALSE,ADD COLUMN IF NOT EXISTS image TEXT,ADD COLUMN IF NOT EXISTS audio TEXT,ADD COLUMN IF NOT EXISTS reply_to TEXT,ADD COLUMN IF NOT EXISTS file_name TEXT,ADD COLUMN IF NOT EXISTS file_data TEXT,ADD COLUMN IF NOT EXISTS deleted BOOLEAN DEFAULT FALSE`);
await pool.query(`CREATE TABLE IF NOT EXISTS group_messages(id SERIAL PRIMARY KEY,sender TEXT,sender_name TEXT,text TEXT,image TEXT,audio TEXT,created_at TIMESTAMP DEFAULT NOW())`);
await pool.query(`ALTER TABLE group_messages ADD COLUMN IF NOT EXISTS sender TEXT,ADD COLUMN IF NOT EXISTS sender_name TEXT,ADD COLUMN IF NOT EXISTS text TEXT,ADD COLUMN IF NOT EXISTS image TEXT,ADD COLUMN IF NOT EXISTS audio TEXT,ADD COLUMN IF NOT EXISTS created_at TIMESTAMP DEFAULT NOW()`);
await pool.query(`CREATE TABLE IF NOT EXISTS chat_clears(email TEXT,other TEXT,up_to_id INT DEFAULT 0,PRIMARY KEY(email,other))`);
await pool.query(`CREATE TABLE IF NOT EXISTS contacts(owner TEXT,contact_email TEXT,saved_name TEXT,PRIMARY KEY(owner,contact_email))`);
await pool.query(`CREATE TABLE IF NOT EXISTS reactions(message_id INT,email TEXT,emoji TEXT,PRIMARY KEY(message_id,email))`);
await pool.query(`CREATE TABLE IF NOT EXISTS blocks(blocker TEXT,blocked TEXT,PRIMARY KEY(blocker,blocked))`);
await pool.query(`CREATE TABLE IF NOT EXISTS polls(id SERIAL PRIMARY KEY,question TEXT,option1 TEXT,option2 TEXT,created_by TEXT,created_at TIMESTAMP DEFAULT NOW())`);
await pool.query(`CREATE TABLE IF NOT EXISTS poll_votes(poll_id INT,email TEXT,choice INT,PRIMARY KEY(poll_id,email))`);
await pool.query(`CREATE TABLE IF NOT EXISTS meetings(id SERIAL PRIMARY KEY,title TEXT,date TEXT,time TEXT,host TEXT,created_at TIMESTAMP DEFAULT NOW())`);
await pool.query(`ALTER TABLE meetings ADD COLUMN IF NOT EXISTS title TEXT,ADD COLUMN IF NOT EXISTS date TEXT,ADD COLUMN IF NOT EXISTS time TEXT,ADD COLUMN IF NOT EXISTS host TEXT,ADD COLUMN IF NOT EXISTS created_at TIMESTAMP DEFAULT NOW(),ADD COLUMN IF NOT EXISTS full_name TEXT,ADD COLUMN IF NOT EXISTS gender TEXT,ADD COLUMN IF NOT EXISTS username TEXT,ADD COLUMN IF NOT EXISTS meeting_password TEXT,ADD COLUMN IF NOT EXISTS department TEXT,ADD COLUMN IF NOT EXISTS location TEXT,ADD COLUMN IF NOT EXISTS reminded BOOLEAN DEFAULT FALSE`);
await pool.query(`CREATE TABLE IF NOT EXISTS summaries(id SERIAL PRIMARY KEY,email TEXT,title TEXT,notes TEXT,summary TEXT,created_at TIMESTAMP DEFAULT NOW())`);
await pool.query(`ALTER TABLE summaries ADD COLUMN IF NOT EXISTS email TEXT,ADD COLUMN IF NOT EXISTS title TEXT,ADD COLUMN IF NOT EXISTS notes TEXT,ADD COLUMN IF NOT EXISTS summary TEXT,ADD COLUMN IF NOT EXISTS created_at TIMESTAMP DEFAULT NOW()`);
console.log("Database ready");}
const otps={},resets={};
const hash=p=>crypto.createHash("sha256").update(p).digest("hex");
const makeOtp=()=>Math.floor(100000+Math.random()*900000).toString();
const findUser=async e=>{const r=await pool.query("SELECT * FROM app_users WHERE email=$1",[e]);return r.rows[0];};
async function sendMail(email,subject,html){
const res=await fetch("https://api.brevo.com/v3/smtp/email",{method:"POST",headers:{"api-key":process.env.BREVO_API_KEY,"Content-Type":"application/json"},body:JSON.stringify({sender:{email:process.env.EMAIL_USER,name:"AI Meeting"},to:[{email}],subject,htmlContent:html})});
if(!res.ok)throw new Error(await res.text());}
const sendOTP=(e,o)=>sendMail(e,"Your OTP Code",`<h2>Your OTP is: ${o}</h2><p>Valid for 5 minutes.</p>`);
setInterval(async()=>{try{
const r=await pool.query("SELECT * FROM meetings WHERE reminded=FALSE AND host IS NOT NULL");
for(const m of r.rows){const diff=Date.parse(m.date+"T"+m.time+":00+05:30")-Date.now();
if(diff>0&&diff<=3600000){await sendMail(m.host,"Meeting Reminder: "+m.title,`<h2>${m.title}</h2><p>${m.date} at ${m.time}</p>`);
await pool.query("UPDATE meetings SET reminded=TRUE WHERE id=$1",[m.id]);}}
}catch(e){console.log(e.message);}},60000);

app.post("/send-otp",async(req,res)=>{try{
const{name,email,password}=req.body;
if(!name||!email||!password)return res.json({ok:false,msg:"Please fill all fields"});
if(await findUser(email))return res.json({ok:false,msg:"This email is already registered. Please login."});
const otp=makeOtp();otps[email]={otp,time:Date.now(),name,pass:hash(password)};
await sendOTP(email,otp);res.json({ok:true,msg:"OTP sent. Please check your email."});
}catch(e){res.json({ok:false,msg:"OTP could not be sent."});}});
app.post("/verify-otp",async(req,res)=>{try{
const{email,otp}=req.body,d=otps[email];
if(!d)return res.json({ok:false,msg:"Please request an OTP first"});
if(Date.now()-d.time>300000)return res.json({ok:false,msg:"OTP expired."});
if(d.otp!==otp)return res.json({ok:false,msg:"Wrong OTP"});
await pool.query("INSERT INTO app_users(name,email,password)VALUES($1,$2,$3)",[d.name,email,d.pass]);
delete otps[email];res.json({ok:true,msg:"Account created. Now please login."});
}catch(e){res.json({ok:false,msg:"Account could not be saved."});}});
app.post("/login",async(req,res)=>{try{
const u=await findUser(req.body.email);
if(!u||u.password!==hash(req.body.password||""))return res.json({ok:false,msg:"Wrong email or password"});
res.json({ok:true,msg:"Welcome "+u.name,name:u.name,email:u.email});
}catch(e){res.json({ok:false,msg:"Login failed."});}});
app.post("/forgot-otp",async(req,res)=>{try{
if(!req.body.email)return res.json({ok:false,msg:"Please enter your email"});
if(!(await findUser(req.body.email)))return res.json({ok:false,msg:"No account found with this email"});
const otp=makeOtp();resets[req.body.email]={otp,time:Date.now()};
await sendOTP(req.body.email,otp);res.json({ok:true,msg:"OTP sent."});
}catch(e){res.json({ok:false,msg:"OTP could not be sent."});}});
app.post("/reset-password",async(req,res)=>{try{
const{email,otp,password}=req.body,d=resets[email];
if(!d)return res.json({ok:false,msg:"Please request an OTP first"});
if(Date.now()-d.time>300000)return res.json({ok:false,msg:"OTP expired."});
if(d.otp!==otp)return res.json({ok:false,msg:"Wrong OTP"});
if(!password)return res.json({ok:false,msg:"Please enter a new password"});
await pool.query("UPDATE app_users SET password=$1 WHERE email=$2",[hash(password),email]);
delete resets[email];res.json({ok:true,msg:"Password changed. Now please login."});
}catch(e){res.json({ok:false,msg:"Password could not be changed."});}});
app.post("/update-name",async(req,res)=>{try{
if(!req.body.name)return res.json({ok:false,msg:"Please enter your name"});
await pool.query("UPDATE app_users SET name=$1 WHERE email=$2",[req.body.name,req.body.email]);
res.json({ok:true,msg:"Name updated",name:req.body.name});
}catch(e){res.json({ok:false,msg:"Name could not be updated"});}});
app.post("/change-password",async(req,res)=>{try{
const u=await findUser(req.body.email);
if(!u||u.password!==hash(req.body.currentPassword||""))return res.json({ok:false,msg:"Current password is wrong"});
if(!req.body.newPassword)return res.json({ok:false,msg:"Please enter a new password"});
await pool.query("UPDATE app_users SET password=$1 WHERE email=$2",[hash(req.body.newPassword),req.body.email]);
res.json({ok:true,msg:"Password changed"});
}catch(e){res.json({ok:false,msg:"Password could not be changed"});}});
app.post("/upload-photo",async(req,res)=>{try{
if(!req.body.photo)return res.json({ok:false,msg:"Please select a photo"});
await pool.query("UPDATE app_users SET photo=$1 WHERE email=$2",[req.body.photo,req.body.email]);
res.json({ok:true,msg:"Photo updated"});
}catch(e){res.json({ok:false,msg:"Photo could not be saved"});}});
app.get("/me",async(req,res)=>{try{const u=await findUser(req.query.me);
res.json({ok:true,name:u?u.name:"",photo:u?u.photo:null,hideLastSeen:u?!!u.hide_last_seen:false});
}catch(e){res.json({ok:false});}});
app.post("/toggle-privacy",async(req,res)=>{try{
const u=await findUser(req.body.email),val=!(u&&u.hide_last_seen);
await pool.query("UPDATE app_users SET hide_last_seen=$1 WHERE email=$2",[val,req.body.email]);
res.json({ok:true,hideLastSeen:val,msg:val?"Last seen hidden":"Last seen visible"});
}catch(e){res.json({ok:false,msg:"Could not change"});}});
app.post("/add-contact",async(req,res)=>{try{
const{owner,email,savedName}=req.body;
if(!email||!savedName)return res.json({ok:false,msg:"Please enter name and email"});
if(email===owner)return res.json({ok:false,msg:"You cannot add yourself"});
if(!(await findUser(email)))return res.json({ok:false,msg:"No account found with this email."});
await pool.query(`INSERT INTO contacts(owner,contact_email,saved_name)VALUES($1,$2,$3)ON CONFLICT(owner,contact_email)DO UPDATE SET saved_name=$3`,[owner,email,savedName]);
res.json({ok:true,msg:"Contact saved"});
}catch(e){res.json({ok:false,msg:"Contact could not be saved"});}});
app.post("/delete-user",async(req,res)=>{try{const e=req.body.email;
await pool.query("DELETE FROM messages WHERE sender=$1 OR receiver=$1",[e]);
await pool.query("DELETE FROM group_messages WHERE sender=$1",[e]);
await pool.query("DELETE FROM contacts WHERE owner=$1 OR contact_email=$1",[e]);
await pool.query("DELETE FROM blocks WHERE blocker=$1 OR blocked=$1",[e]);
await pool.query("DELETE FROM app_users WHERE email=$1",[e]);res.json({ok:true});
}catch(e){res.json({ok:false,msg:"Error: "+e.message});}});
app.post("/delete-contact",async(req,res)=>{try{
await pool.query("DELETE FROM contacts WHERE owner=$1 AND contact_email=$2",[req.body.owner,req.body.email]);
res.json({ok:true});}catch(e){res.json({ok:false});}});
app.post("/toggle-block",async(req,res)=>{try{const{me,other}=req.body;
const r=await pool.query("SELECT * FROM blocks WHERE blocker=$1 AND blocked=$2",[me,other]);
if(r.rows.length){await pool.query("DELETE FROM blocks WHERE blocker=$1 AND blocked=$2",[me,other]);
return res.json({ok:true,blocked:false});}
await pool.query("INSERT INTO blocks(blocker,blocked)VALUES($1,$2)",[me,other]);
res.json({ok:true,blocked:true});}catch(e){res.json({ok:false});}});
app.post("/react",async(req,res)=>{try{
await pool.query(`INSERT INTO reactions(message_id,email,emoji)VALUES($1,$2,$3)ON CONFLICT(message_id,email)DO UPDATE SET emoji=$3`,[req.body.id,req.body.email,req.body.emoji]);
res.json({ok:true});}catch(e){res.json({ok:false});}});
app.post("/create-poll",async(req,res)=>{try{
const{question,option1,option2,createdBy}=req.body;
if(!question||!option1||!option2)return res.json({ok:false,msg:"Fill question and both options"});
await pool.query("INSERT INTO polls(question,option1,option2,created_by)VALUES($1,$2,$3,$4)",[question,option1,option2,createdBy]);
res.json({ok:true});}catch(e){res.json({ok:false,msg:"Poll could not be created"});}});
app.get("/polls",async(req,res)=>{try{
const r=await pool.query(`SELECT p.*,(SELECT COUNT(*)FROM poll_votes WHERE poll_id=p.id AND choice=1)AS votes1,(SELECT COUNT(*)FROM poll_votes WHERE poll_id=p.id AND choice=2)AS votes2,(SELECT choice FROM poll_votes WHERE poll_id=p.id AND email=$1)AS my_choice FROM polls p ORDER BY p.id DESC`,[req.query.me||""]);
res.json({ok:true,polls:r.rows});}catch(e){res.json({ok:false,polls:[]});}});
app.post("/vote",async(req,res)=>{try{
await pool.query(`INSERT INTO poll_votes(poll_id,email,choice)VALUES($1,$2,$3)ON CONFLICT(poll_id,email)DO UPDATE SET choice=$3`,[req.body.pollId,req.body.email,req.body.choice]);
res.json({ok:true});}catch(e){res.json({ok:false});}});
app.post("/delete-poll",async(req,res)=>{try{
await pool.query("DELETE FROM poll_votes WHERE poll_id=$1",[req.body.id]);
await pool.query("DELETE FROM polls WHERE id=$1",[req.body.id]);res.json({ok:true});
}catch(e){res.json({ok:false});}});
app.post("/ping",async(req,res)=>{try{
await pool.query("UPDATE app_users SET last_seen=NOW(),typing_to=$1,typing_at=NOW()WHERE email=$2",[req.body.typingTo||null,req.body.email]);
res.json({ok:true});}catch(e){res.json({ok:false});}});
app.get("/unread",async(req,res)=>{try{
const r=await pool.query("SELECT COUNT(*)AS c FROM messages WHERE receiver=$1 AND seen=FALSE",[req.query.me]);
res.json({ok:true,count:Number(r.rows[0].c)});}catch(e){res.json({ok:false,count:0});}});
app.get("/users",async(req,res)=>{try{const me=req.query.me||"";
const r=await pool.query(`SELECT u.name,u.email,u.photo,
(SELECT saved_name FROM contacts WHERE owner=$1 AND contact_email=u.email)AS saved_name,
EXISTS(SELECT 1 FROM blocks WHERE blocker=$1 AND blocked=u.email)AS blocked_by_me,
CASE WHEN u.hide_last_seen THEN NULL ELSE EXTRACT(EPOCH FROM u.last_seen)*1000 END AS last_seen_ms,
u.typing_to,EXTRACT(EPOCH FROM u.typing_at)*1000 AS typing_ms,
(SELECT COUNT(*)FROM messages WHERE sender=u.email AND receiver=$1 AND seen=FALSE)AS unread_count,
(SELECT sender FROM messages WHERE(sender=$1 AND receiver=u.email)OR(sender=u.email AND receiver=$1)ORDER BY id DESC LIMIT 1)AS last_sender,
(SELECT seen FROM messages WHERE(sender=$1 AND receiver=u.email)OR(sender=u.email AND receiver=$1)ORDER BY id DESC LIMIT 1)AS last_seen_flag,
(SELECT text FROM messages WHERE(sender=$1 AND receiver=u.email)OR(sender=u.email AND receiver=$1)ORDER BY id DESC LIMIT 1)AS last_text,
(SELECT created_at FROM messages WHERE(sender=$1 AND receiver=u.email)OR(sender=u.email AND receiver=$1)ORDER BY id DESC LIMIT 1)AS last_time
FROM app_users u WHERE u.email<>$1 ORDER BY last_time DESC NULLS LAST,u.name`,[me]);
res.json({ok:true,users:r.rows});}catch(e){res.json({ok:false,users:[]});}});
app.get("/messages",async(req,res)=>{try{
await pool.query("UPDATE messages SET seen=TRUE WHERE sender=$1 AND receiver=$2 AND seen=FALSE",[req.query.other,req.query.me]);
const r=await pool.query(`SELECT id,sender,receiver,text,image,audio,reply_to,file_name,file_data,deleted,created_at,seen,
(SELECT string_agg(emoji,' ')FROM reactions WHERE message_id=messages.id)AS reactions FROM messages
WHERE((sender=$1 AND receiver=$2)OR(sender=$2 AND receiver=$1))
AND id>COALESCE((SELECT up_to_id FROM chat_clears WHERE email=$1 AND other=$2),0)ORDER BY id`,[req.query.me,req.query.other]);
res.json({ok:true,messages:r.rows});}catch(e){res.json({ok:false,messages:[]});}});
app.post("/send-message",async(req,res)=>{try{
const{sender,receiver,text,image,audio,replyTo,fileName,fileData}=req.body;
if(!sender||!receiver||(!text&&!image&&!audio&&!fileData))return res.json({ok:false});
let b=await pool.query("SELECT * FROM blocks WHERE blocker=$1 AND blocked=$2",[receiver,sender]);
if(b.rows.length)return res.json({ok:false,blocked:true});
b=await pool.query("SELECT * FROM blocks WHERE blocker=$1 AND blocked=$2",[sender,receiver]);
if(b.rows.length)return res.json({ok:false,blocked:true});
await pool.query(`INSERT INTO messages(sender,receiver,text,image,audio,reply_to,file_name,file_data)VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
[sender,receiver,text||"",image||null,audio||null,replyTo||null,fileName||null,fileData||null]);
res.json({ok:true});}catch(e){res.json({ok:false});}});
app.post("/edit-message",async(req,res)=>{try{
if(!req.body.text)return res.json({ok:false});
await pool.query("UPDATE messages SET text=$1 WHERE id=$2 AND sender=$3 AND deleted=FALSE",[req.body.text,req.body.id,req.body.me]);
res.json({ok:true});}catch(e){res.json({ok:false});}});
app.post("/delete-message",async(req,res)=>{try{
await pool.query(`UPDATE messages SET text='This message was deleted',image=NULL,audio=NULL,file_name=NULL,file_data=NULL,deleted=TRUE WHERE id=$1 AND sender=$2`,[req.body.id,req.body.me]);
res.json({ok:true});}catch(e){res.json({ok:false});}});
app.post("/clear-chat",async(req,res)=>{try{const{me,other}=req.body;
const r=await pool.query(`SELECT COALESCE(MAX(id),0)AS max_id FROM messages WHERE(sender=$1 AND receiver=$2)OR(sender=$2 AND receiver=$1)`,[me,other]);
await pool.query(`INSERT INTO chat_clears(email,other,up_to_id)VALUES($1,$2,$3)ON CONFLICT(email,other)DO UPDATE SET up_to_id=$3`,[me,other,r.rows[0].max_id]);
res.json({ok:true});}catch(e){res.json({ok:false});}});
app.get("/group-messages",async(req,res)=>{try{
const r=await pool.query("SELECT * FROM group_messages ORDER BY id");
res.json({ok:true,messages:r.rows});}catch(e){res.json({ok:false,messages:[]});}});
app.post("/send-group-message",async(req,res)=>{try{
const{sender,senderName,text,image,audio}=req.body;
if(!sender||(!text&&!image&&!audio))return res.json({ok:false});
await pool.query("INSERT INTO group_messages(sender,sender_name,text,image,audio)VALUES($1,$2,$3,$4,$5)",[sender,senderName,text||"",image||null,audio||null]);
res.json({ok:true});}catch(e){res.json({ok:false});}});
app.post("/delete-group-message",async(req,res)=>{try{
await pool.query("DELETE FROM group_messages WHERE id=$1 AND sender=$2",[req.body.id,req.body.me]);
res.json({ok:true});}catch(e){res.json({ok:false});}});
app.post("/create-meeting",async(req,res)=>{try{
const{title,date,time,host,fullName,gender,username,password,confirmPassword,department,location}=req.body;
if(!fullName||!title||!date||!time||!gender||!username||!password||!department||!location)return res.json({ok:false,msg:"Please fill all fields"});
if(password!==confirmPassword)return res.json({ok:false,msg:"Password and Confirm Password do not match"});
await pool.query(`INSERT INTO meetings(title,date,time,host,full_name,gender,username,meeting_password,department,location)VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
[title,date,time,host,fullName,gender,username,hash(password),department,location]);
res.json({ok:true,msg:"Meeting scheduled"});
}catch(e){res.json({ok:false,msg:"Error: "+e.message});}});
app.post("/update-meeting",async(req,res)=>{try{
const{id,title,date,time,fullName,gender,username,password,confirmPassword,department,location}=req.body;
if(!fullName||!title||!date||!time||!gender||!username||!department||!location)return res.json({ok:false,msg:"Please fill all fields"});
if(password&&password!==confirmPassword)return res.json({ok:false,msg:"Password and Confirm Password do not match"});
if(password)await pool.query(`UPDATE meetings SET title=$1,date=$2,time=$3,full_name=$4,gender=$5,username=$6,meeting_password=$7,department=$8,location=$9,reminded=FALSE WHERE id=$10`,
[title,date,time,fullName,gender,username,hash(password),department,location,id]);
else await pool.query(`UPDATE meetings SET title=$1,date=$2,time=$3,full_name=$4,gender=$5,username=$6,department=$7,location=$8,reminded=FALSE WHERE id=$9`,
[title,date,time,fullName,gender,username,department,location,id]);
res.json({ok:true,msg:"Meeting updated"});
}catch(e){res.json({ok:false,msg:"Error: "+e.message});}});
app.get("/meetings",async(req,res)=>{try{
const r=await pool.query("SELECT * FROM meetings ORDER BY date,time");
res.json({ok:true,meetings:r.rows});}catch(e){res.json({ok:false,meetings:[]});}});
app.post("/delete-meeting",async(req,res)=>{try{
await pool.query("DELETE FROM meetings WHERE id=$1",[req.body.id]);res.json({ok:true});
}catch(e){res.json({ok:false});}});
function makeSummary(text){
const s=(text.replace(/\s+/g," ").match(/[^.!?]+[.!?]+/g)||[text]).map(x=>x.trim()).filter(x=>x.length>15);
if(s.length<=3)return s.map(x=>"- "+x).join("\n");
const w={};text.toLowerCase().replace(/[^a-z0-9 ]/g,"").split(" ").forEach(x=>{if(x.length>3)w[x]=(w[x]||0)+1;});
return s.map((x,i)=>({x,i,score:x.toLowerCase().split(" ").reduce((a,y)=>a+(w[y]||0),0)}))
.sort((a,b)=>b.score-a.score).slice(0,3).sort((a,b)=>a.i-b.i).map(o=>"- "+o.x).join("\n");}
app.post("/summarize",async(req,res)=>{try{
const{email,title,notes}=req.body;
if(!notes||notes.trim().length<30)return res.json({ok:false,msg:"Please write longer meeting notes"});
const summary=makeSummary(notes);
await pool.query("INSERT INTO summaries(email,title,notes,summary)VALUES($1,$2,$3,$4)",[email,title||"Meeting Summary",notes,summary]);
res.json({ok:true,summary});}catch(e){res.json({ok:false,msg:"Summary could not be made"});}});
app.get("/summaries",async(req,res)=>{try{
const r=await pool.query("SELECT * FROM summaries WHERE email=$1 ORDER BY id DESC",[req.query.me]);
res.json({ok:true,summaries:r.rows});}catch(e){res.json({ok:false,summaries:[]});}});
app.post("/delete-summary",async(req,res)=>{try{
await pool.query("DELETE FROM summaries WHERE id=$1 AND email=$2",[req.body.id,req.body.email]);
res.json({ok:true});}catch(e){res.json({ok:false});}});

const CSS=`*{box-sizing:border-box}body{margin:0;font-family:'Segoe UI',Arial;background:linear-gradient(135deg,#eef2ff,#fdf4ff)}
.wrap{width:94%;max-width:700px;margin:24px auto}h2{color:#1e293b}
.card{background:#fff;border-radius:14px;padding:16px 18px;margin:12px 0;display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.card small{color:#64748b;display:block;margin-top:3px}
.btn{background:linear-gradient(135deg,#6366f1,#a855f7);color:#fff;border:0;padding:11px 20px;border-radius:10px;cursor:pointer;font-weight:600}
.edit{background:#fef3c7;color:#92400e;border:0;padding:9px 14px;border-radius:9px;cursor:pointer}
.del{background:#fee2e2;color:#dc2626;border:0;padding:9px 14px;border-radius:9px;cursor:pointer}
.join{background:linear-gradient(135deg,#6366f1,#a855f7);color:#fff;border:0;padding:9px 16px;border-radius:9px;cursor:pointer}
.chips{display:flex;gap:8px;flex-wrap:wrap;margin:14px 0}
.chip{border:1px solid #e2e8f0;background:#fff;border-radius:20px;padding:9px 18px;cursor:pointer;color:#475569;font-weight:600}
.chip.active{background:linear-gradient(135deg,#6366f1,#a855f7);color:#fff}
.status{display:inline-block;font-size:11px;font-weight:700;padding:3px 10px;border-radius:12px;margin-left:8px}
.pending{background:#fef3c7;color:#92400e}.completed{background:#dcfce7;color:#166534}.today{background:#dbeafe;color:#1d4ed8}
input,select,textarea{width:100%;padding:13px;border:1px solid #e2e8f0;border-radius:10px;margin:6px 0 12px;font-size:15px;font-family:inherit;background:#fff}
label{font-size:14px;font-weight:600;color:#334155}
.box{background:#fff;padding:28px;border-radius:18px;width:92%;max-width:460px;margin:24px auto}`;
const HEAD=t=>`<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>${t}</title><style>${CSS}</style></head><body>`;
const STATUS=`function isDone(m){var t=Date.parse((m.date||"")+"T"+(m.time||"00:00")+":00");return !isNaN(t)&&t<Date.now();}
function isToday(m){return m.date===new Date().toLocaleDateString("en-CA");}
function badge(m){if(isDone(m))return "<span class='status completed'>Completed</span>";
if(isToday(m))return "<span class='status today'>Today</span>";
return "<span class='status pending'>Pending</span>";}`;

app.get("/",(req,res)=>res.send(HEAD("AI Meeting")+`
<style>body{background:#075e54;display:flex;justify-content:center;align-items:center;min-height:100vh}
.box{text-align:center;max-width:380px}input{border-radius:24px}
button{width:100%;padding:13px;border:0;border-radius:24px;background:#25d366;color:#fff;font-size:16px;cursor:pointer;margin:6px 0}
a{color:#128c7e;cursor:pointer}#msg{color:#075e54;min-height:20px}</style>
<div class="box"><h1>AI Meeting</h1><h3 id="title">Create Account</h3>
<input id="name" placeholder="Full Name"><input id="email" type="email" placeholder="Email">
<input id="password" type="password" placeholder="Password">
<button id="mainBtn" onclick="mainAction()">Send OTP</button>
<div id="otpBox" style="display:none"><input id="otp" placeholder="Enter 6-digit OTP">
<button id="otpBtn" onclick="otpAction()">Verify OTP</button></div>
<p id="msg"></p><p id="switch">Already have an account? <a onclick="showLogin()">Login</a></p>
<p id="forgot" style="display:none"><a onclick="showForgot()">Forgot Password?</a></p></div>
<script>
var mode="signup";
function v(id){return document.getElementById(id).value.trim();}
function say(t){document.getElementById("msg").innerText=t;}
function el(id){return document.getElementById(id);}
async function post(u,d){var r=await fetch(u,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(d)});return r.json();}
async function mainAction(){
if(mode==="login"){var d=await post("/login",{email:v("email"),password:v("password")});say(d.msg);
if(d.ok){localStorage.setItem("name",d.name);localStorage.setItem("email",d.email);location.href="/dashboard";}return;}
if(mode==="forgot"){say("Sending OTP...");var d=await post("/forgot-otp",{email:v("email")});say(d.msg);
if(d.ok){el("otpBox").style.display="block";el("password").style.display="block";el("password").placeholder="New Password";}return;}
say("Sending OTP...");var d=await post("/send-otp",{name:v("name"),email:v("email"),password:v("password")});
say(d.msg);if(d.ok)el("otpBox").style.display="block";}
async function otpAction(){
if(mode==="forgot"){var d=await post("/reset-password",{email:v("email"),otp:v("otp"),password:v("password")});
say(d.msg);if(d.ok)showLogin();return;}
var d=await post("/verify-otp",{email:v("email"),otp:v("otp")});say(d.msg);if(d.ok)showLogin();}
function showLogin(){mode="login";el("title").innerText="Login";el("name").style.display="none";
el("otpBox").style.display="none";el("password").style.display="block";el("password").placeholder="Password";
el("mainBtn").innerText="Login";el("switch").innerHTML='New user? <a onclick="location.reload()">Create Account</a>';
el("forgot").style.display="block";}
function showForgot(){mode="forgot";el("title").innerText="Forgot Password";el("name").style.display="none";
el("otpBox").style.display="none";el("password").style.display="none";el("otpBtn").innerText="Change Password";
el("mainBtn").innerText="Send OTP";el("switch").innerHTML='Remember? <a onclick="showLogin()">Login</a>';
el("forgot").style.display="none";say("");}
</script></body></html>`));

app.get("/dashboard",(req,res)=>res.send(HEAD("Dashboard")+`
<style>body{display:flex}.side{width:230px;background:linear-gradient(180deg,#312e81,#0f172a);color:#cbd5e1;padding:20px 14px;min-height:100vh;position:sticky;top:0;height:100vh;overflow:auto}
.side b{color:#fff;font-size:20px;display:block;padding:4px 10px 20px}
.side a{display:block;color:#cbd5e1;padding:11px 14px;border-radius:10px;cursor:pointer;text-decoration:none}
.side a:hover,.side a.on{background:linear-gradient(135deg,#6366f1,#a855f7);color:#fff}
.badge2{background:#ef4444;color:#fff;border-radius:12px;padding:1px 8px;font-size:12px;display:none}
.main{flex:1;padding:20px 26px;min-width:0}
.welcome{color:#fff;border-radius:18px;padding:30px;background:linear-gradient(135deg,#6366f1,#8b5cf6,#c026d3)}
.welcome h1{margin:0 0 8px}.stats{display:grid;grid-template-columns:repeat(4,1fr);gap:16px;margin-top:18px}
.stat{background:#fff;border-radius:16px;padding:20px;border-top:5px solid #6366f1;cursor:pointer}
.stat:nth-child(2){border-top-color:#f59e0b}.stat:nth-child(3){border-top-color:#22c55e}.stat:nth-child(4){border-top-color:#ec4899}
.stat h2{margin:0;font-size:30px}.stat p{color:#64748b;margin:5px 0 0}
.cols{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-top:18px}
.panel{background:#fff;border-radius:16px;padding:20px}.panel h3{margin:0 0 10px;color:#1e293b}
.mrow{display:flex;justify-content:space-between;align-items:center;padding:11px 0;border-bottom:1px solid #f1f5f9;gap:8px}
.mrow small{color:#64748b;display:block}
.quick{display:grid;grid-template-columns:repeat(4,1fr);gap:16px;margin-top:18px}
.quick button{border:0;border-radius:16px;padding:22px 8px;color:#fff;font-weight:600;font-size:15px;cursor:pointer}
.quick button:nth-child(1){background:#6366f1}.quick button:nth-child(2){background:#0ea5e9}
.quick button:nth-child(3){background:#f59e0b}.quick button:nth-child(4){background:#22c55e}
.search{max-width:420px;border-radius:24px}
body.dark{background:#0f172a}body.dark .stat,body.dark .panel{background:#1e293b;color:#f1f5f9}
body.dark h2,body.dark .panel h3{color:#f1f5f9}
@media(max-width:800px){.side{display:none}.stats,.quick{grid-template-columns:1fr 1fr}.cols{grid-template-columns:1fr}}
</style>
<div class="side"><b>AI Meeting</b>
<a class="on">Dashboard</a>
<a onclick="location.href='/schedule'">Schedule Meeting</a>
<a onclick="location.href='/all-meetings'">All Meetings</a>
<a onclick="location.href='/all-meetings?filter=pending'">Pending Meetings</a>
<a onclick="location.href='/all-meetings?filter=completed'">Completed Meetings</a>
<a onclick="location.href='/calendar'">Calendar</a>
<a onclick="location.href='/group-chat'">Group Chat</a>
<a onclick="location.href='/chats'">Chats <span class="badge2" id="badge"></span></a>
<a onclick="location.href='/participants'">Participants</a>
<a onclick="location.href='/ai-summary'">AI Summary</a>
<a onclick="location.href='/settings'">Settings</a>
<a onclick="localStorage.clear();location.href='/'">Logout</a></div>
<div class="main">
<div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap"><h2 style="flex:1">Dashboard</h2>
<input class="search" id="search" placeholder="Search meetings..." oninput="render()">
<button class="btn" onclick="toggleDark()">Dark Mode</button></div>
<div class="welcome"><h1 id="welcome"></h1><p>Manage meetings, chat and get AI summaries.</p></div>
<div class="stats">
<div class="stat" onclick="location.href='/all-meetings'"><h2 id="total">0</h2><p>Total Meetings</p></div>
<div class="stat" onclick="location.href='/all-meetings?filter=pending'"><h2 id="pend">0</h2><p>Pending Meetings</p></div>
<div class="stat" onclick="location.href='/all-meetings?filter=completed'"><h2 id="comp">0</h2><p>Completed Meetings</p></div>
<div class="stat" onclick="location.href='/ai-summary'"><h2 id="summ">0</h2><p>AI Summaries</p></div></div>
<div class="cols">
<div class="panel"><h3>Pending Meetings</h3><div id="plist">Loading...</div></div>
<div class="panel"><h3>Completed Meetings</h3><div id="clist">Loading...</div></div></div>
<div class="quick">
<button onclick="location.href='/schedule'">Create Meeting</button>
<button onclick="location.href='/all-meetings'">Join Meeting</button>
<button onclick="location.href='/calendar'">Calendar</button>
<button onclick="location.href='/chats'">Chat</button></div></div>
<script>
var email=localStorage.getItem("email");if(!email)location.href="/";
if(localStorage.getItem("dark")==="1")document.body.classList.add("dark");
function toggleDark(){document.body.classList.toggle("dark");
localStorage.setItem("dark",document.body.classList.contains("dark")?"1":"0");}
document.getElementById("welcome").innerText="Welcome, "+(localStorage.getItem("name")||"");
${STATUS}
var all=[];
function row(m,join){var d=document.createElement("div");d.className="mrow";
d.innerHTML="<div><b></b>"+badge(m)+"<small>"+m.date+" at "+m.time+"</small></div>"+(join?"<button class='join'>Join</button>":"");
d.querySelector("b").innerText=m.title;
if(join)d.querySelector("button").onclick=function(){location.href="/join?id="+m.id+"&title="+encodeURIComponent(m.title);};
return d;}
function render(){var q=document.getElementById("search").value.toLowerCase();
function match(m){return (m.title+" "+(m.department||"")).toLowerCase().includes(q);}
var p=all.filter(function(m){return !isDone(m)&&match(m);});
var c=all.filter(function(m){return isDone(m)&&match(m);}).reverse();
var pb=document.getElementById("plist");pb.innerHTML=p.length?"":"<p>No pending meetings</p>";
p.slice(0,5).forEach(function(m){pb.appendChild(row(m,true));});
var cb=document.getElementById("clist");cb.innerHTML=c.length?"":"<p>No completed meetings yet</p>";
c.slice(0,5).forEach(function(m){cb.appendChild(row(m,false));});}
fetch("/meetings").then(function(r){return r.json();}).then(function(d){all=d.meetings;
document.getElementById("total").innerText=all.length;
document.getElementById("pend").innerText=all.filter(function(m){return !isDone(m);}).length;
document.getElementById("comp").innerText=all.filter(isDone).length;render();});
fetch("/summaries?me="+encodeURIComponent(email)).then(function(r){return r.json();})
.then(function(d){document.getElementById("summ").innerText=d.summaries.length;});
function ping(){fetch("/ping",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email:email})});
fetch("/unread?me="+encodeURIComponent(email)).then(function(r){return r.json();}).then(function(d){
var b=document.getElementById("badge");b.innerText=d.count;b.style.display=d.count?"inline-block":"none";});}
ping();setInterval(ping,5000);
</script></body></html>`));

app.get("/schedule",(req,res)=>res.send(HEAD("Schedule Meeting")+`
<div class="box"><h2 id="heading">Schedule Meeting</h2>
<label>Full Name</label><input id="fullName">
<label>Project Title</label><input id="title" placeholder="Project Discussion">
<label>Date</label><input id="date" type="date">
<label>Time</label><input id="time" type="time">
<label>Gender</label><select id="gender"><option value="">Select Gender</option><option>Male</option><option>Female</option><option>Other</option></select>
<label>Username</label><input id="username">
<label>Password</label><input id="password" type="password">
<label>Confirm Password</label><input id="confirmPassword" type="password">
<label>Department</label><select id="department"><option value="">Select Department</option><option>IT</option><option>HR</option><option>Sales</option><option>Marketing</option><option>Finance</option><option>Other</option></select>
<label>Location</label><input id="location" placeholder="Your current location">
<button class="btn" style="width:100%" onclick="getLoc()">Use My Current Location</button>
<button class="btn" id="saveBtn" style="width:100%;margin-top:12px" onclick="save()">Schedule Meeting</button>
<button class="btn" style="width:100%;margin-top:12px;background:#f1f5f9;color:#334155" onclick="location.href='/dashboard'">Back to Dashboard</button>
<p id="msg" style="text-align:center;color:#16a34a"></p></div>
<script>
if(!localStorage.getItem("email"))location.href="/";
document.getElementById("fullName").value=localStorage.getItem("name")||"";
function v(id){return document.getElementById(id).value.trim();}
var editId=new URLSearchParams(location.search).get("id");
if(editId){document.getElementById("heading").innerText="Edit Meeting";
document.getElementById("saveBtn").innerText="Update Meeting";
fetch("/meetings").then(function(r){return r.json();}).then(function(d){
var m=d.meetings.find(function(x){return String(x.id)===editId;});if(!m)return;
["fullName|full_name","title|title","date|date","time|time","gender|gender","username|username","department|department","location|location"]
.forEach(function(p){var a=p.split("|");document.getElementById(a[0]).value=m[a[1]]||"";});});}
function getLoc(){var msg=document.getElementById("msg");msg.innerText="Finding location...";
navigator.geolocation.getCurrentPosition(async function(pos){
try{var r=await fetch("https://nominatim.openstreetmap.org/reverse?format=json&lat="+pos.coords.latitude+"&lon="+pos.coords.longitude);
var d=await r.json();document.getElementById("location").value=d.display_name||"";}
catch(e){document.getElementById("location").value=pos.coords.latitude+", "+pos.coords.longitude;}
msg.innerText="Location added";},function(){msg.innerText="Please allow location permission";});}
async function save(){
var r=await fetch(editId?"/update-meeting":"/create-meeting",{method:"POST",headers:{"Content-Type":"application/json"},
body:JSON.stringify({id:editId,fullName:v("fullName"),title:v("title"),date:v("date"),time:v("time"),gender:v("gender"),
username:v("username"),password:v("password"),confirmPassword:v("confirmPassword"),department:v("department"),
location:v("location"),host:localStorage.getItem("email")})});
var d=await r.json();document.getElementById("msg").innerText=d.msg;
if(d.ok)setTimeout(function(){location.href="/dashboard";},900);}
</script></body></html>`));

app.get("/all-meetings",(req,res)=>res.send(HEAD("All Meetings")+`
<div class="wrap"><button class="btn" onclick="location.href='/dashboard'">Back to Dashboard</button>
<h2 id="heading">All Meetings</h2>
<div class="chips">
<button class="chip" id="chip-all" onclick="setF('all')">All</button>
<button class="chip" id="chip-pending" onclick="setF('pending')">Pending</button>
<button class="chip" id="chip-completed" onclick="setF('completed')">Completed</button>
<button class="chip" id="chip-today" onclick="setF('today')">Aaj ni</button></div>
<div id="list">Loading...</div></div>
<script>
if(!localStorage.getItem("email"))location.href="/";
${STATUS}
var all=[],filter=new URLSearchParams(location.search).get("filter")||"all";
function setF(f){filter=f;render();}
function render(){
["all","pending","completed","today"].forEach(function(f){
document.getElementById("chip-"+f).classList.toggle("active",f===filter);});
document.getElementById("heading").innerText=
filter==="pending"?"Pending Meetings":filter==="completed"?"Completed Meetings":
filter==="today"?"Aaj ni Meetings":"All Meetings";
var list=all;
if(filter==="pending")list=list.filter(function(m){return !isDone(m);});
if(filter==="completed")list=list.filter(isDone).reverse();
if(filter==="today")list=list.filter(isToday);
var box=document.getElementById("list");
if(!list.length){box.innerHTML="<p>Ahi koi meeting nathi.</p>";return;}
box.innerHTML="";
list.forEach(function(m){var d=document.createElement("div");d.className="card";
d.innerHTML="<div style='flex:1'><b></b>"+badge(m)+"<small>"+m.date+" at "+m.time+"</small><small class='x'></small></div>"+
"<button class='join'>Join</button><button class='edit'>Edit</button><button class='del'>Delete</button>";
d.querySelector("b").innerText=m.title;
d.querySelector(".x").innerText=[m.full_name,m.department,m.location].filter(Boolean).join(" | ");
d.querySelector(".join").onclick=function(){location.href="/join?id="+m.id+"&title="+encodeURIComponent(m.title);};
d.querySelector(".edit").onclick=function(){location.href="/schedule?id="+m.id;};
d.querySelector(".del").onclick=async function(){
await fetch("/delete-meeting",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({id:m.id})});load();};
box.appendChild(d);});}
async function load(){var r=await fetch("/meetings");var d=await r.json();all=d.meetings;render();}
load();
</script></body></html>`));

app.get("/calendar",(req,res)=>res.send(HEAD("Calendar")+`
<style>.grid{display:grid;grid-template-columns:repeat(7,1fr);gap:8px}
.day{background:#fff;border-radius:12px;padding:14px 6px;text-align:center;min-height:52px}
.day.head{background:#312e81;color:#fff;font-weight:600;min-height:auto}
.day.has{background:linear-gradient(135deg,#6366f1,#a855f7);color:#fff;font-weight:700}
.day.done{background:#dcfce7;color:#166534;font-weight:700}
.day small{display:block;font-size:10px}</style>
<div class="wrap"><button class="btn" onclick="location.href='/dashboard'">Back to Dashboard</button>
<h2 id="month"></h2><div class="grid" id="grid"></div>
<h2>Meetings This Month</h2><div id="list">Loading...</div></div>
<script>
if(!localStorage.getItem("email"))location.href="/";
${STATUS}
fetch("/meetings").then(function(r){return r.json();}).then(function(d){
var now=new Date(),y=now.getFullYear(),mo=now.getMonth();
document.getElementById("month").innerText=now.toLocaleString("en",{month:"long",year:"numeric"});
var by={};d.meetings.forEach(function(m){(by[m.date]=by[m.date]||[]).push(m);});
var g=document.getElementById("grid");
["Sun","Mon","Tue","Wed","Thu","Fri","Sat"].forEach(function(x){g.innerHTML+="<div class='day head'>"+x+"</div>";});
var first=new Date(y,mo,1).getDay(),days=new Date(y,mo+1,0).getDate();
for(var i=0;i<first;i++)g.innerHTML+="<div></div>";
for(var day=1;day<=days;day++){
var key=y+"-"+String(mo+1).padStart(2,"0")+"-"+String(day).padStart(2,"0"),has=by[key];
var done=has&&has.every(isDone);
g.innerHTML+="<div class='day"+(has?(done?" done":" has"):"")+"'>"+day+(has?"<small>"+has.length+" meeting</small>":"")+"</div>";}
var prefix=y+"-"+String(mo+1).padStart(2,"0");
var list=d.meetings.filter(function(m){return m.date&&m.date.startsWith(prefix);});
var box=document.getElementById("list");
if(!list.length){box.innerHTML="<p>No meetings this month.</p>";return;}
box.innerHTML="";
list.forEach(function(m){var div=document.createElement("div");div.className="card";
div.innerHTML="<div><b></b>"+badge(m)+"<small>"+m.date+" at "+m.time+"</small></div>";
div.querySelector("b").innerText=m.title;box.appendChild(div);});});
</script></body></html>`));

app.get("/join",(req,res)=>res.send(HEAD("Join Meeting")+`
<style>body{background:#0f172a}.head{display:flex;justify-content:space-between;align-items:center;padding:12px 18px;color:#fff;gap:10px}
.head button{background:#dc2626;color:#fff;border:0;padding:10px 20px;border-radius:9px;cursor:pointer;font-weight:600}
#aiStatus{font-size:13px;color:#a5b4fc}iframe{width:100%;height:calc(100vh - 58px);border:0;display:block}</style>
<div class="head"><div><b id="title">Meeting</b><div id="aiStatus">AI sambhalse, summary automatic banse</div></div>
<button id="leaveBtn" onclick="leave()">Leave Meeting</button></div>
<iframe id="video" allow="camera; microphone; fullscreen; display-capture; autoplay"></iframe>
<script>
var me=localStorage.getItem("email");if(!me)location.href="/";
var q=new URLSearchParams(location.search),mt=q.get("title")||"Meeting";
document.getElementById("title").innerText=mt;
document.getElementById("video").src="https://meet.jit.si/AIMeetingAssistantRoom"+(q.get("id")||"1")+
"#userInfo.displayName=%22"+encodeURIComponent(localStorage.getItem("name")||"Guest")+"%22";
var transcript="",leaving=false,rec=null;
var SR=window.SpeechRecognition||window.webkitSpeechRecognition;
if(SR){rec=new SR();rec.lang="gu-IN";rec.continuous=true;
rec.onresult=function(e){for(var i=e.resultIndex;i<e.results.length;i++)
if(e.results[i].isFinal)transcript+=e.results[i][0].transcript+". ";
document.getElementById("aiStatus").innerText="AI sambhali rahyu che... "+transcript.length+" akshar";};
rec.onend=function(){if(!leaving)try{rec.start();}catch(e){}};
rec.onerror=function(){};try{rec.start();}catch(e){}}
else document.getElementById("aiStatus").innerText="Chrome vapro, AI summary mate";
async function leave(){leaving=true;if(rec)try{rec.stop();}catch(e){}
var b=document.getElementById("leaveBtn");b.innerText="Summary banavi rahyu che...";b.disabled=true;
var notes=transcript.trim();
if(notes.length<30)notes="Meeting "+mt+" puri thai. Aa meeting ma "+
(localStorage.getItem("name")||"participant")+" hajir hata. Meeting ma kai khaas bolvanu nondhayu nahi.";
try{await fetch("/summarize",{method:"POST",headers:{"Content-Type":"application/json"},
body:JSON.stringify({email:me,title:mt,notes:notes})});}catch(e){}
location.href="/ai-summary";}
</script></body></html>`));

app.get("/participants",(req,res)=>res.send(HEAD("Participants")+`
<style>.avatar{width:50px;height:50px;border-radius:50%;background:linear-gradient(135deg,#6366f1,#a855f7);color:#fff;display:flex;align-items:center;justify-content:center;font-size:21px;font-weight:bold;overflow:hidden;flex-shrink:0}
.avatar img{width:100%;height:100%;object-fit:cover}.dot{width:10px;height:10px;border-radius:50%;background:#cbd5e1;display:inline-block}
.dot.on{background:#22c55e}.chat{margin-left:auto;background:#22c55e;color:#fff;border:0;padding:9px 18px;border-radius:9px;cursor:pointer}</style>
<div class="wrap"><button class="btn" onclick="location.href='/dashboard'">Back to Dashboard</button>
<h2>Participants</h2><div id="list">Loading...</div></div>
<script>
var me=localStorage.getItem("email");if(!me)location.href="/";
function online(u){return u.last_seen_ms&&(Date.now()-u.last_seen_ms)<12000;}
fetch("/users?me="+encodeURIComponent(me)).then(function(r){return r.json();}).then(function(d){
var box=document.getElementById("list");box.innerHTML="";
var mc=document.createElement("div");mc.className="card";
mc.innerHTML="<div class='avatar'>"+(localStorage.getItem("name")||"?").charAt(0).toUpperCase()+
"</div><div><b></b><small>"+me+" (You)</small><small><span class='dot on'></span> Online</small></div>";
mc.querySelector("b").innerText=localStorage.getItem("name")||"";box.appendChild(mc);
fetch("/me?me="+encodeURIComponent(me)).then(function(r){return r.json();}).then(function(x){
if(x.photo)mc.querySelector(".avatar").innerHTML="<img src='"+x.photo+"'>";});
d.users.forEach(function(u){var div=document.createElement("div");div.className="card";
div.innerHTML="<div class='avatar'>"+(u.photo?"<img src='"+u.photo+"'>":(u.saved_name||u.name).charAt(0).toUpperCase())+
"</div><div><b></b><small>"+u.email+"</small><small><span class='dot"+(online(u)?" on":"")+"'></span> "+
(online(u)?"Online":"Offline")+"</small></div><button class='chat'>Chat</button><button class='del'>Delete</button>";
div.querySelector("b").innerText=u.saved_name||u.name;
div.querySelector(".chat").onclick=function(){location.href="/chats";};
div.querySelector(".del").onclick=async function(){
if(!confirm(u.email+" valu account delete kari dau? Pachhu nahi ave."))return;
await fetch("/delete-user",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email:u.email})});
location.reload();};
box.appendChild(div);});});
</script></body></html>`));

app.get("/ai-summary",(req,res)=>res.send(HEAD("AI Summary")+`
<div class="wrap"><button class="btn" onclick="location.href='/dashboard'">Back to Dashboard</button>
<div class="card" style="display:block"><h2>AI Summary</h2>
<p style="color:#64748b">Meeting puri thaya pachhi summary automatic ahi avse.</p>
<label>Meeting Title</label><input id="title">
<label>Meeting Notes</label><textarea id="notes" style="min-height:160px"></textarea>
<button class="btn" style="width:100%" onclick="gen()">Generate Summary</button>
<p id="msg" style="color:#dc2626;text-align:center"></p>
<div id="result" style="display:none;background:#eef2ff;border-radius:12px;padding:16px;white-space:pre-line;margin-top:14px"></div></div>
<h2>Saved Summaries</h2><div id="list">Loading...</div></div>
<script>
var me=localStorage.getItem("email");if(!me)location.href="/";
async function gen(){var r=await fetch("/summarize",{method:"POST",headers:{"Content-Type":"application/json"},
body:JSON.stringify({email:me,title:document.getElementById("title").value.trim(),
notes:document.getElementById("notes").value.trim()})});
var d=await r.json();if(!d.ok){document.getElementById("msg").innerText=d.msg;return;}
var b=document.getElementById("result");b.style.display="block";b.innerText=d.summary;load();}
async function load(){var r=await fetch("/summaries?me="+encodeURIComponent(me));var d=await r.json();
var box=document.getElementById("list");
if(!d.summaries.length){box.innerHTML="<p>No summaries yet.</p>";return;}
box.innerHTML="";
d.summaries.forEach(function(s){var div=document.createElement("div");div.className="card";div.style.display="block";
div.innerHTML="<b></b><div style='white-space:pre-line;margin-top:8px'></div><button class='del' style='margin-top:10px'>Delete</button>";
div.querySelector("b").innerText=s.title;div.querySelector("div").innerText=s.summary;
div.querySelector("button").onclick=async function(){
await fetch("/delete-summary",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({id:s.id,email:me})});load();};
box.appendChild(div);});}
load();
</script></body></html>`));

app.get("/settings",(req,res)=>res.send(HEAD("Settings")+`
<div class="box"><h2>Settings</h2>
<img id="preview" style="width:90px;height:90px;border-radius:50%;object-fit:cover;display:none;margin:8px auto">
<label>Profile Photo</label><input id="photo" type="file" accept="image/*">
<button class="btn" style="width:100%" onclick="savePhoto()">Save Photo</button>
<label>Full Name</label><input id="name">
<label>Email</label><input id="email" disabled>
<button class="btn" style="width:100%" onclick="saveName()">Save Name</button>
<h3>Privacy</h3><button class="btn" id="privacyBtn" style="width:100%" onclick="togglePrivacy()">Hide Last Seen</button>
<h3>Change Password</h3>
<label>Current Password</label><input id="currentPassword" type="password">
<label>New Password</label><input id="newPassword" type="password">
<button class="btn" style="width:100%" onclick="savePass()">Change Password</button>
<button class="btn" style="width:100%;margin-top:12px;background:#f1f5f9;color:#334155" onclick="location.href='/dashboard'">Back to Dashboard</button>
<p id="msg" style="text-align:center;color:#16a34a"></p></div>
<script>
var me=localStorage.getItem("email");if(!me)location.href="/";
document.getElementById("name").value=localStorage.getItem("name")||"";
document.getElementById("email").value=me;
function say(t){document.getElementById("msg").innerText=t;}
async function post(u,d){var r=await fetch(u,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(d)});return r.json();}
fetch("/me?me="+encodeURIComponent(me)).then(function(r){return r.json();}).then(function(d){
if(d.photo){var i=document.getElementById("preview");i.src=d.photo;i.style.display="block";}
document.getElementById("privacyBtn").innerText=d.hideLastSeen?"Show Last Seen":"Hide Last Seen";});
async function togglePrivacy(){var d=await post("/toggle-privacy",{email:me});say(d.msg);
document.getElementById("privacyBtn").innerText=d.hideLastSeen?"Show Last Seen":"Hide Last Seen";}
function savePhoto(){var f=document.getElementById("photo").files[0];
if(!f){say("Please select a photo");return;}
var rd=new FileReader();rd.onload=async function(){
var d=await post("/upload-photo",{email:me,photo:rd.result});say(d.msg);
if(d.ok){var i=document.getElementById("preview");i.src=rd.result;i.style.display="block";}};
rd.readAsDataURL(f);}
async function saveName(){var d=await post("/update-name",{email:me,name:document.getElementById("name").value.trim()});
say(d.msg);if(d.ok)localStorage.setItem("name",d.name);}
async function savePass(){var d=await post("/change-password",{email:me,
currentPassword:document.getElementById("currentPassword").value,
newPassword:document.getElementById("newPassword").value});say(d.msg);}
</script></body></html>`));

app.get("/group-chat",(req,res)=>res.send(HEAD("Group Chat")+`
<style>body{background:#ece5dd}#chat{display:flex;flex-direction:column;height:100vh}
.head{background:#075e54;color:#fff;padding:14px 16px;display:flex;gap:12px;align-items:center}
.head button{background:none;border:0;color:#fff;font-size:22px;cursor:pointer}
#msgs{flex:1;overflow-y:auto;padding:14px}
.bubble{max-width:75%;padding:8px 10px;border-radius:8px;margin:5px 0;width:fit-content;background:#fff}
.bubble img{max-width:220px;border-radius:8px;display:block}
.me{background:#dcf8c6;margin-left:auto}.who{font-size:12px;font-weight:bold;color:#128c7e}
.meta{font-size:11px;color:#667781;margin-left:12px}
.poll{background:#fff;border-radius:10px;padding:14px;margin:8px 0;max-width:75%}
.poll button{display:block;width:100%;text-align:left;padding:11px;margin-top:8px;border:1px solid #ddd;border-radius:9px;background:#f8fafc;cursor:pointer}
.poll button.mine{background:#d9fdd3}
#pollForm{display:none;background:#fff;padding:14px}
.row{display:flex;gap:6px;padding:8px;background:#f0f0f0;align-items:center}
.row input[type=text]{flex:1;margin:0;border-radius:24px;border:0;min-width:0}
.small{height:46px;padding:0 12px;border-radius:24px;background:#fff;border:0;cursor:pointer}
.send{height:46px;padding:0 16px;border:0;border-radius:24px;background:#25d366;color:#fff;cursor:pointer}
#emojis{display:none;background:#fff;padding:10px;font-size:24px}#emojis span{cursor:pointer;margin:4px}</style>
<div id="chat"><div class="head"><button onclick="location.href='/dashboard'">←</button>
<div><div style="font-size:18px">Group Chat</div><div style="font-size:12px">All participants</div></div></div>
<div id="msgs"></div><div id="emojis"></div>
<div id="pollForm"><input id="pq" placeholder="Sawal"><input id="p1" placeholder="Pehlo jawab">
<input id="p2" placeholder="Bijo jawab"><button class="btn" style="width:100%" onclick="createPoll()">Poll Bhejo</button></div>
<div class="row"><button class="small" onclick="toggleEmoji()">Emoji</button>
<button class="small" onclick="document.getElementById('photoFile').click()">Photo</button>
<button class="small" id="micBtn" onclick="toggleVoice()">Mic</button>
<button class="small" onclick="togglePoll()">Poll</button>
<input id="photoFile" type="file" accept="image/*" style="display:none" onchange="sendPhoto()">
<input id="text" type="text" placeholder="Message" onkeydown="if(event.key==='Enter')sendMsg()">
<button class="send" onclick="sendMsg()">Send</button></div></div>
<script>
var me=localStorage.getItem("email"),myName=localStorage.getItem("name")||"";
if(!me)location.href="/";
function fmt(t){return new Date(t).toLocaleTimeString([],{hour:"numeric",minute:"2-digit"});}
var eb=document.getElementById("emojis");
"😀 😂 😍 👍 🙏 ❤️ 🔥 🎉 😢 😮 👏 💯".split(" ").forEach(function(e){
var s=document.createElement("span");s.innerText=e;
s.onclick=function(){document.getElementById("text").value+=e;};eb.appendChild(s);});
function toggleEmoji(){eb.style.display=eb.style.display==="block"?"none":"block";}
function togglePoll(){var f=document.getElementById("pollForm");
f.style.display=f.style.display==="block"?"none":"block";}
async function createPoll(){var r=await fetch("/create-poll",{method:"POST",headers:{"Content-Type":"application/json"},
body:JSON.stringify({question:document.getElementById("pq").value.trim(),
option1:document.getElementById("p1").value.trim(),option2:document.getElementById("p2").value.trim(),createdBy:myName})});
var d=await r.json();if(!d.ok){alert(d.msg);return;}togglePoll();load();}
async function post(data){await fetch("/send-group-message",{method:"POST",headers:{"Content-Type":"application/json"},
body:JSON.stringify(Object.assign({sender:me,senderName:myName},data))});load();}
async function load(){
var d=await (await fetch("/group-messages")).json();
var box=document.getElementById("msgs");box.innerHTML="";
d.messages.forEach(function(m){var div=document.createElement("div");
div.className="bubble"+(m.sender===me?" me":"");
if(m.sender!==me){var w=document.createElement("div");w.className="who";w.innerText=m.sender_name;div.appendChild(w);}
if(m.image){var i=document.createElement("img");i.src=m.image;div.appendChild(i);}
if(m.audio){var a=document.createElement("audio");a.controls=true;a.src=m.audio;div.appendChild(a);}
var s=document.createElement("span");s.innerText=m.text||"";
var meta=document.createElement("span");meta.className="meta";meta.innerText=fmt(m.created_at);
div.appendChild(s);div.appendChild(meta);
if(m.sender===me){var del=document.createElement("span");
del.style.cssText="font-size:11px;color:#dc2626;cursor:pointer;margin-left:8px";del.innerText="Delete";
del.onclick=async function(){await fetch("/delete-group-message",{method:"POST",headers:{"Content-Type":"application/json"},
body:JSON.stringify({id:m.id,me:me})});load();};div.appendChild(del);}
box.appendChild(div);});
var pd=await (await fetch("/polls?me="+encodeURIComponent(me))).json();
pd.polls.forEach(function(p){var div=document.createElement("div");div.className="poll";
var q=document.createElement("b");q.innerText="📊 "+p.question;div.appendChild(q);
[[1,p.option1,p.votes1],[2,p.option2,p.votes2]].forEach(function(o){
var b=document.createElement("button");b.innerText=o[1]+" ("+o[2]+" vote)";
if(p.my_choice===o[0])b.className="mine";
b.onclick=async function(){await fetch("/vote",{method:"POST",headers:{"Content-Type":"application/json"},
body:JSON.stringify({pollId:p.id,email:me,choice:o[0]})});load();};div.appendChild(b);});
if(p.created_by===myName){var del=document.createElement("button");
del.innerText="Delete Poll";del.style.background="#fee2e2";del.style.color="#dc2626";
del.onclick=async function(){await fetch("/delete-poll",{method:"POST",headers:{"Content-Type":"application/json"},
body:JSON.stringify({id:p.id})});load();};div.appendChild(del);}
box.appendChild(div);});
box.scrollTop=box.scrollHeight;}
function sendMsg(){var i=document.getElementById("text"),t=i.value.trim();if(!t)return;i.value="";post({text:t});}
function sendPhoto(){var f=document.getElementById("photoFile").files[0];if(!f)return;
var rd=new FileReader();rd.onload=function(){post({text:"",image:rd.result});};rd.readAsDataURL(f);}
var recorder=null,chunks=[];
async function toggleVoice(){var btn=document.getElementById("micBtn");
if(recorder&&recorder.state==="recording"){recorder.stop();return;}
try{var stream=await navigator.mediaDevices.getUserMedia({audio:true});
recorder=new MediaRecorder(stream);chunks=[];
recorder.ondataavailable=function(e){chunks.push(e.data);};
recorder.onstop=function(){btn.innerText="Mic";stream.getTracks().forEach(function(t){t.stop();});
var rd=new FileReader();rd.onload=function(){post({text:"",audio:rd.result});};
rd.readAsDataURL(new Blob(chunks,{type:"audio/webm"}));};
recorder.start();btn.innerText="Stop";}catch(e){alert("Please allow microphone permission");}}
load();setInterval(load,5000);
</script></body></html>`));

app.get("/chats",(req,res)=>res.send(HEAD("Chats")+`
<style>body{background:#f0f2f5;display:flex;height:100vh;overflow:hidden}
#home{width:380px;flex-shrink:0;background:#fff;border-right:1px solid #e9edef;display:flex;flex-direction:column}
.head{padding:14px 16px 8px;display:flex;align-items:center}.head h2{flex:1;margin:0}
.newChat{width:42px;height:42px;border-radius:50%;background:#00a884;color:#fff;border:0;font-size:22px;cursor:pointer}
.searchBar{padding:6px 14px}.searchBar input{margin:0;border-radius:24px;border:0;background:#f0f2f5}
#list{flex:1;overflow-y:auto}
.user{display:flex;align-items:center;gap:12px;padding:10px 14px;cursor:pointer}
.user:hover,.user.selected{background:#f0f2f5}
.avatar{width:49px;height:49px;border-radius:50%;background:#128c7e;color:#fff;display:flex;align-items:center;justify-content:center;font-size:21px;font-weight:bold;overflow:hidden;flex-shrink:0}
.avatar img{width:100%;height:100%;object-fit:cover}
.info{flex:1;min-width:0}.name{font-size:17px}
.last{font-size:14px;color:#667781;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tick{color:#53bdeb}.timeCol{text-align:right;font-size:12px;color:#667781}
.unread{background:#25d366;color:#fff;border-radius:50%;min-width:20px;height:20px;display:inline-flex;align-items:center;justify-content:center;font-size:12px;padding:0 5px}
#right{flex:1;display:flex;flex-direction:column;min-width:0;background:#efeae2}
#placeholder{flex:1;display:flex;align-items:center;justify-content:center;background:#f8f9fa;color:#667781;font-size:18px}
#chat{display:none;flex-direction:column;height:100vh}
.chat-head{background:#f0f2f5;padding:8px 16px;display:flex;align-items:center;gap:12px;position:relative}
.chat-head .avatar{width:40px;height:40px;font-size:17px}
.back{display:none;background:none;border:0;font-size:22px;cursor:pointer}
.headBtn{margin-left:auto;background:none;border:0;cursor:pointer;padding:8px}
#menu{display:none;position:absolute;right:10px;top:56px;background:#fff;border-radius:8px;box-shadow:0 4px 18px rgba(0,0,0,.25);min-width:220px;z-index:5}
#menu div{padding:13px 16px;cursor:pointer}#menu div:hover{background:#f5f5f5}
#msgs{flex:1;overflow-y:auto;padding:16px}
.bubble{max-width:75%;padding:7px 9px;border-radius:8px;margin:3px 0;width:fit-content;cursor:pointer;box-shadow:0 1px 1px rgba(0,0,0,.13)}
.bubble img{max-width:260px;border-radius:8px;display:block}
.me{background:#d9fdd3;margin-left:auto}.other{background:#fff}
.replyIn{background:rgba(0,0,0,.06);border-left:3px solid #25d366;padding:6px 8px;border-radius:6px;font-size:13px;color:#555;margin-bottom:5px}
.deleted{color:#888;font-style:italic}.meta{font-size:11px;color:#667781;float:right;margin:8px 0 0 14px}
#msgMenu{display:none;position:fixed;background:#fff;border-radius:8px;box-shadow:0 4px 18px rgba(0,0,0,.3);min-width:210px;z-index:9}
#msgMenu div{padding:12px 16px;cursor:pointer}#msgMenu div:hover{background:#f5f5f5}
#replyBar{display:none;background:#f0f2f5;padding:6px 14px}
#replyBar .inner{background:#fff;border-left:4px solid #25d366;border-radius:8px;padding:8px 12px;font-size:13px}
#emojis{display:none;background:#fff;padding:10px;font-size:26px}#emojis span{cursor:pointer;margin:5px}
#attach{display:none;background:#fff;padding:14px;gap:22px}
#attach div{text-align:center;cursor:pointer;font-size:13px}
.row{display:flex;gap:8px;padding:8px 14px;background:#f0f2f5;align-items:center}
.inputBox{flex:1;display:flex;align-items:center;background:#fff;border-radius:26px;padding:0 6px}
.inputBox input{flex:1;margin:0;border:0;min-width:0}
.iconBtn{background:none;border:0;font-size:22px;cursor:pointer;padding:6px}
.round{width:50px;height:50px;border-radius:50%;background:#00a884;color:#fff;border:0;font-size:20px;cursor:pointer}
#toast{display:none;position:fixed;top:14px;left:50%;transform:translateX(-50%);background:#111b21;color:#fff;padding:13px 20px;border-radius:24px;z-index:50}
@media(max-width:800px){#home{width:100%}#right{display:none}
body.chatOpen #home{display:none}body.chatOpen #right{display:flex}.back{display:block}}
</style>
<div id="toast"></div>
<div id="home"><div class="head"><h2>Chats</h2>
<button class="newChat" style="background:#f0f2f5;color:#54656f" onclick="location.href='/dashboard'">⋮</button>
<button class="newChat" onclick="addContact()">+</button></div>
<div class="searchBar"><input id="searchUser" placeholder="Search or start a new chat" oninput="loadUsers()"></div>
<div class="chips" style="padding:8px 14px;margin:0">
<button class="chip active" id="chipAll" onclick="setFilter('all')">All</button>
<button class="chip" id="chipUnread" onclick="setFilter('unread')">Unread</button></div>
<div id="list"><p style="padding:16px">Loading...</p></div></div>
<div id="right"><div id="placeholder">Chat pasand karo</div>
<div id="chat"><div class="chat-head">
<button class="back" onclick="back()">←</button>
<div class="avatar" id="chatAvatar">?</div>
<div><div id="chatName" style="font-size:17px"></div>
<div id="chatStatus" style="font-size:13px;color:#667781"></div></div>
<button class="headBtn" onclick="videoCall()">Video Call</button>
<button class="headBtn" style="font-size:22px;margin-left:0" onclick="toggleMenu(event)">⋮</button>
<div id="menu">
<div onclick="deleteContact()">🗑️ Delete contact name</div>
<div id="blockItem" onclick="toggleBlock()">🚫 Block</div>
<div onclick="clearChat()">Clear chat</div>
<div onclick="back()">Close chat</div></div></div>
<div id="msgs"></div><div id="msgMenu"></div>
<div id="contactBox" style="display:none;position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:20;align-items:center;justify-content:center">
<div style="background:#fff;width:92%;max-width:380px;border-radius:14px;padding:24px">
<h3 style="margin:0 0 14px">New Contact</h3>
<input id="cName" placeholder="Contact ka naam, jaise Rahul">
<input id="cEmail" type="email" placeholder="Uska email">
<p id="cMsg" style="color:#dc2626;min-height:18px"></p>
<div style="display:flex;gap:10px">
<button class="btn" style="flex:1;background:#f0f2f5;color:#111" onclick="closeContact()">Cancel</button>
<button class="btn" style="flex:1;background:#00a884" onclick="saveContact()">Save</button>
</div></div></div>
<div id="replyBar"><div class="inner"><span id="replyText"></span>
<button style="float:right;border:0;background:none;cursor:pointer" onclick="cancelReply()">X</button></div></div>
<div id="emojis"></div>
<div id="attach">
<div onclick="document.getElementById('photoFile').click()">🖼️<br>Gallery</div>
<div onclick="document.getElementById('docFile').click()">📄<br>Document</div>
<div onclick="sendLocation()">📍<br>Location</div></div>
<div class="row"><div class="inputBox">
<button class="iconBtn" onclick="toggleEmoji()">😊</button>
<input id="text" type="text" placeholder="Type a message"
onkeydown="if(event.key==='Enter')sendMsg()" oninput="ping(other);toggleSend()">
<button class="iconBtn" onclick="toggleAttach()">📎</button></div>
<input id="photoFile" type="file" accept="image/*" style="display:none" onchange="sendPhoto()">
<input id="docFile" type="file" style="display:none" onchange="sendFile()">
<button class="round" id="micBtn" onclick="micOrSend()">🎤</button></div>
</div></div>
<script>
var me=localStorage.getItem("email");if(!me)location.href="/";
var other=null,timer=null,replyTo=null,filter="all",editingId=null,blocked=false;
function fmt(t){return t?new Date(t).toLocaleTimeString([],{hour:"numeric",minute:"2-digit"}):"";}
function ping(t){fetch("/ping",{method:"POST",headers:{"Content-Type":"application/json"},
body:JSON.stringify({email:me,typingTo:t||null})});}
ping();setInterval(function(){ping(other);},5000);
function toast(t){var x=document.getElementById("toast");x.innerText=t;x.style.display="block";
setTimeout(function(){x.style.display="none";},3000);}
function addContact(){document.getElementById("contactBox").style.display="flex";}
function closeContact(){document.getElementById("contactBox").style.display="none";}
async function saveContact(){
var n=document.getElementById("cName").value.trim(),e=document.getElementById("cEmail").value.trim();
if(!n||!e){document.getElementById("cMsg").innerText="Naam aur email dono likho";return;}
var d=await (await fetch("/add-contact",{method:"POST",headers:{"Content-Type":"application/json"},
body:JSON.stringify({owner:me,email:e,savedName:n})})).json();
if(!d.ok){document.getElementById("cMsg").innerText=d.msg;return;}
closeContact();loadUsers();}
async function deleteContact(){
await fetch("/delete-contact",{method:"POST",headers:{"Content-Type":"application/json"},
body:JSON.stringify({owner:me,email:other})});toast("Contact name deleted");loadUsers();}
function setFilter(f){filter=f;
document.getElementById("chipAll").classList.toggle("active",f==="all");
document.getElementById("chipUnread").classList.toggle("active",f==="unread");loadUsers();}
async function toggleBlock(){
var d=await (await fetch("/toggle-block",{method:"POST",headers:{"Content-Type":"application/json"},
body:JSON.stringify({me:me,other:other})})).json();
blocked=d.blocked;
document.getElementById("blockItem").innerText=blocked?"✅ Unblock":"🚫 Block";
toast(blocked?"Blocked":"Unblocked");loadUsers();}
var eb=document.getElementById("emojis");
"😀 😂 😍 👍 🙏 ❤️ 🔥 🎉 😢 😮 👏 💯 😊 🤣 😘 😎".split(" ").forEach(function(e){
var s=document.createElement("span");s.innerText=e;
s.onclick=function(){document.getElementById("text").value+=e;toggleSend();};eb.appendChild(s);});
function toggleEmoji(){eb.style.display=eb.style.display==="block"?"none":"block";
document.getElementById("attach").style.display="none";}
function toggleAttach(){var a=document.getElementById("attach");
a.style.display=a.style.display==="flex"?"none":"flex";eb.style.display="none";}
function toggleMenu(e){e.stopPropagation();var m=document.getElementById("menu");
m.style.display=m.style.display==="block"?"none":"block";}
document.addEventListener("click",function(){
document.getElementById("menu").style.display="none";
document.getElementById("msgMenu").style.display="none";});
function toggleSend(){var has=document.getElementById("text").value.trim();
document.getElementById("micBtn").innerText=
(recorder&&recorder.state==="recording")?"⏹":(has?"➤":"🎤");}
function cancelReply(){replyTo=null;document.getElementById("replyBar").style.display="none";}
function videoCall(){
var room="AIChat"+[me,other].sort().join("").replace(/[^a-z0-9]/gi,"").slice(0,40);
window.open("https://meet.jit.si/"+room+"#userInfo.displayName=%22"+
encodeURIComponent(localStorage.getItem("name")||"Guest")+"%22","_blank");}
async function clearChat(){if(!confirm("Clear this chat?"))return;
await fetch("/clear-chat",{method:"POST",headers:{"Content-Type":"application/json"},
body:JSON.stringify({me:me,other:other})});loadMsgs();}
async function loadUsers(){
var d=await (await fetch("/users?me="+encodeURIComponent(me))).json();
var q=document.getElementById("searchUser").value.toLowerCase();
var users=d.users.filter(function(u){return (u.saved_name||u.name).toLowerCase().includes(q);});
if(filter==="unread")users=users.filter(function(u){return Number(u.unread_count)>0;});
var box=document.getElementById("list");
if(!users.length){box.innerHTML="<p style='padding:16px;color:#667781'>No chats found.</p>";return;}
box.innerHTML="";
users.forEach(function(u){var unread=Number(u.unread_count)||0;
var div=document.createElement("div");
div.className="user"+(u.email===other?" selected":"");
var tick=u.last_sender===me?(u.last_seen_flag?"<span class='tick'>✓✓</span> ":"✓✓ "):"";
div.innerHTML="<div class='avatar'>"+(u.photo?"<img src='"+u.photo+"'>":(u.saved_name||u.name).charAt(0).toUpperCase())+
"</div><div class='info'><div class='name'></div><div class='last'>"+tick+"<span class='lt'></span></div></div>"+
"<div class='timeCol'>"+fmt(u.last_time)+(unread?"<br><span class='unread'>"+unread+"</span>":"")+"</div>";
div.querySelector(".name").innerText=(u.saved_name||u.name)+(u.blocked_by_me?" 🚫":"");
div.querySelector(".lt").innerText=u.last_text||"Tap to chat";
div.onclick=function(){openChat(u);};box.appendChild(div);});}
function openChat(u){other=u.email;blocked=!!u.blocked_by_me;
document.getElementById("blockItem").innerText=blocked?"✅ Unblock":"🚫 Block";
document.body.classList.add("chatOpen");
document.getElementById("placeholder").style.display="none";
document.getElementById("chat").style.display="flex";
document.getElementById("chatName").innerText=u.saved_name||u.name;
document.getElementById("chatAvatar").innerHTML=
u.photo?"<img src='"+u.photo+"'>":(u.saved_name||u.name).charAt(0).toUpperCase();
loadMsgs();loadUsers();clearInterval(timer);timer=setInterval(loadMsgs,3000);}
function back(){clearInterval(timer);other=null;cancelReply();
document.body.classList.remove("chatOpen");
document.getElementById("chat").style.display="none";
document.getElementById("placeholder").style.display="flex";loadUsers();}
async function loadStatus(){
var d=await (await fetch("/users?me="+encodeURIComponent(me))).json();
var u=d.users.find(function(x){return x.email===other;});if(!u)return;
var typing=u.typing_to===me&&u.typing_ms&&(Date.now()-u.typing_ms)<5000;
var online=u.last_seen_ms&&(Date.now()-u.last_seen_ms)<12000;
document.getElementById("chatStatus").innerText=
typing?"typing...":online?"online":u.last_seen_ms?"last seen "+fmt(Number(u.last_seen_ms)):"";}
function showMenu(e,m){e.stopPropagation();
var menu=document.getElementById("msgMenu");menu.innerHTML="";
var row=document.createElement("div");row.style.cssText="font-size:23px;padding:10px 14px";
"❤️ 😂 👍 😮 😢 🙏".split(" ").forEach(function(emoji){
var s=document.createElement("span");s.innerText=emoji;s.style.cursor="pointer";
s.onclick=async function(){await fetch("/react",{method:"POST",headers:{"Content-Type":"application/json"},
body:JSON.stringify({id:m.id,email:me,emoji:emoji})});loadMsgs();};row.appendChild(s);});
menu.appendChild(row);
function item(label,fn){var d=document.createElement("div");d.innerText=label;d.onclick=fn;menu.appendChild(d);}
item("Reply",function(){replyTo=m.text||"Photo / Voice / File";
document.getElementById("replyText").innerText=replyTo;
document.getElementById("replyBar").style.display="block";
document.getElementById("text").focus();});
if(m.sender===me&&m.text&&!m.deleted)item("✏️ Edit message",function(){
editingId=m.id;var i=document.getElementById("text");i.value=m.text;i.focus();toggleSend();
toast("Message badal kar Send dabao");});
if(m.sender===me&&!m.deleted)item("Delete for everyone",async function(){
await fetch("/delete-message",{method:"POST",headers:{"Content-Type":"application/json"},
body:JSON.stringify({id:m.id,me:me})});loadMsgs();});
menu.style.display="block";
menu.style.left=Math.min(e.clientX,innerWidth-230)+"px";
menu.style.top=Math.min(e.clientY,innerHeight-300)+"px";}
async function loadMsgs(){loadStatus();
var d=await (await fetch("/messages?me="+encodeURIComponent(me)+"&other="+encodeURIComponent(other))).json();
var box=document.getElementById("msgs");box.innerHTML="";
d.messages.forEach(function(m){var div=document.createElement("div");
div.className="bubble "+(m.sender===me?"me":"other");
div.onclick=function(e){showMenu(e,m);};
if(m.reply_to&&!m.deleted){var rp=document.createElement("div");
rp.className="replyIn";rp.innerText=m.reply_to;div.appendChild(rp);}
if(m.image){var i=document.createElement("img");i.src=m.image;div.appendChild(i);}
if(m.audio){var a=document.createElement("audio");a.controls=true;a.src=m.audio;div.appendChild(a);}
if(m.file_data){var a=document.createElement("a");a.href=m.file_data;
a.download=m.file_name||"file";a.innerText="Download: "+(m.file_name||"file");div.appendChild(a);}
var s=document.createElement("span");
if(m.deleted){s.className="deleted";
s.innerText=m.sender===me?"🚫 You deleted this message":"🚫 This message was deleted";}
else s.innerText=m.text||"";
var meta=document.createElement("span");meta.className="meta";
meta.innerHTML=fmt(m.created_at)+(m.sender===me&&!m.deleted?
(m.seen?" <span class='tick'>✓✓</span>":" ✓✓"):"");
div.appendChild(s);div.appendChild(meta);
if(m.reactions){var r=document.createElement("div");r.innerText=m.reactions;div.appendChild(r);}
box.appendChild(div);});
box.scrollTop=box.scrollHeight;}
async function post(data){
var d=await (await fetch("/send-message",{method:"POST",headers:{"Content-Type":"application/json"},
body:JSON.stringify(Object.assign({sender:me,receiver:other,replyTo:replyTo},data))})).json();
if(d.blocked)toast("🚫 Block hai, message nahi jayega");
cancelReply();loadMsgs();loadUsers();}
async function sendMsg(){var i=document.getElementById("text"),t=i.value.trim();
if(!t)return;i.value="";toggleSend();
if(editingId){await fetch("/edit-message",{method:"POST",headers:{"Content-Type":"application/json"},
body:JSON.stringify({id:editingId,me:me,text:t})});editingId=null;loadMsgs();loadUsers();return;}
post({text:t});}
function sendPhoto(){var f=document.getElementById("photoFile").files[0];if(!f)return;
var rd=new FileReader();rd.onload=function(){post({text:"",image:rd.result});};rd.readAsDataURL(f);}
function sendFile(){var f=document.getElementById("docFile").files[0];if(!f)return;
var rd=new FileReader();rd.onload=function(){post({text:"",fileName:f.name,fileData:rd.result});};rd.readAsDataURL(f);}
function sendLocation(){navigator.geolocation.getCurrentPosition(function(p){
post({text:"My location: https://www.google.com/maps?q="+p.coords.latitude+","+p.coords.longitude});},
function(){alert("Please allow location permission");});}
var recorder=null,chunks=[];
function micOrSend(){
if(document.getElementById("text").value.trim()){sendMsg();return;}
toggleVoice();}
async function toggleVoice(){
if(recorder&&recorder.state==="recording"){recorder.stop();return;}
try{var stream=await navigator.mediaDevices.getUserMedia({audio:true});
recorder=new MediaRecorder(stream);chunks=[];
recorder.ondataavailable=function(e){chunks.push(e.data);};
recorder.onstop=function(){stream.getTracks().forEach(function(t){t.stop();});toggleSend();
var rd=new FileReader();rd.onload=function(){post({text:"",audio:rd.result});};
rd.readAsDataURL(new Blob(chunks,{type:"audio/webm"}));};
recorder.start();toggleSend();}catch(e){alert("Please allow microphone permission");}}
loadUsers();setInterval(loadUsers,5000);
</script></body></html>`));

initDB().then(()=>app.listen(process.env.PORT||3000,()=>console.log("Server is running")))
.catch(e=>{console.log("Database error:",e.message);
app.listen(process.env.PORT||3000,()=>console.log("Server is running"));});
Paste karne se pehle ye dhyaan rakhna:

- *1.* GitHub me `server.js` kholo, pencil dabao
- *2.* Purana code pura select karo: *Ctrl + A*, phir *Delete*
- *3.* Ab naya code paste karo
- *4.* Sabse upar dekho, pehli line ye honi chahiye: `const express=require("express");`
- *5.* Neeche ja kar aakhri line dekho, ye honi chahiye: `app.listen(process.env.PORT||3000,()=>console.log("Server is running"));});`
- *6.* *Commit changes* dabao
- *7.* Render ke *Logs* me *Server is running* aana chahiye

Paste karke batao, pehli line dikhi kya?
