const bcrypt = require('bcryptjs'), pool = require('./pool');
(async () => {
  const hash = await bcrypt.hash('teacher123', 10);
  const schoolHash = await bcrypt.hash('teacher123', 10);
  const s = await pool.query(`INSERT INTO schools(code,name,password_hash) VALUES('GOV-TW-0142','Tribal Higher Secondary School',$1)
    ON CONFLICT(code) DO UPDATE SET name=EXCLUDED.name, password_hash=COALESCE(schools.password_hash, EXCLUDED.password_hash) RETURNING id`, [schoolHash]);
  const sid = s.rows[0].id;
  await pool.query(`INSERT INTO users(school_id,name,email,password_hash,role) VALUES($1,'Ms. R. Mohanty','teacher@school.edu',$2,'teacher') ON CONFLICT(email) DO NOTHING`, [sid, hash]);
  for (const [n, e] of [['Rupa Hembram','rupa@school.edu'],['Sita Tudu','sita@school.edu'],['Mahesh Murmu','mahesh@school.edu']])
    await pool.query(`INSERT INTO users(school_id,name,email,password_hash,role,class_no) VALUES($1,$2,$3,$4,'student',5) ON CONFLICT(email) DO NOTHING`, [sid, n, e, hash]);
  const exists = await pool.query(`SELECT 1 FROM modules WHERE title='Water Cycle'`);
  if (!exists.rowCount) {
    const m = (await pool.query(`INSERT INTO modules(class_no,subject,title) VALUES(5,'Science','Water Cycle') RETURNING id`)).rows[0].id;
    const L = [['Introduction','Water moves between the earth, the sky and back again. This journey is called the water cycle.'],
      ['Evaporation','The sun heats water in rivers and seas. It turns into vapour and rises into the air.'],
      ['Condensation','High in the sky the vapour cools and forms tiny droplets. Together they make clouds.'],
      ['Precipitation','When clouds hold too much water it falls as rain, hail or snow.'],
      ['Quiz','Let us check what we learned about the water cycle.']];
    for (let i = 0; i < L.length; i++) await pool.query(`INSERT INTO lessons(module_id,position,title,content) VALUES($1,$2,$3,$4)`, [m, i+1, ...L[i]]);
    const Q = [['What is the main source of water on Earth?',['Rain','Sun','Wind','Soil'],0],
      ['What makes water rise as vapour?',['Cold','Heat of the sun','Wind','Moon'],1],
      ['Clouds are formed by which process?',['Evaporation','Precipitation','Condensation','Melting'],2],
      ['Rain, hail and snow are called?',['Precipitation','Evaporation','Collection','Vapour'],0]];
    for (const [p, o, a] of Q) await pool.query(`INSERT INTO questions(module_id,prompt,options,answer) VALUES($1,$2,$3,$4)`, [m, p, JSON.stringify(o), a]);
    await pool.query(`INSERT INTO modules(class_no,subject,title) VALUES(6,'Maths','Fractions'),(4,'EVS','Our Environment')`);
  }
  console.log('Seeded. Login: School ID GOV-TW-0142 / teacher123 (change this password before deploying)');
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
