require('dotenv').config();
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const { connect } = require('../config/db');
const { School, User, Module, Lesson, Question, Class, Subject, ClassSubject } = require('../models');

(async () => {
  const { mem } = await connect();
  const hash = await bcrypt.hash('teacher123', 10);

  let school = await School.findOne({ code: 'GOV-TW-0142' });
  if (!school) school = await School.create({
    code: 'GOV-TW-0142', name: 'Tribal Higher Secondary School', password_hash: hash,
    languages: ['Santali', 'Ho', 'Mundari', 'Kui']
  });
  else if (!school.password_hash) { school.password_hash = hash; await school.save(); }

  const { ensureDefaultClasses } = require('../lib/default-classes');
  const addedClasses = await ensureDefaultClasses(school.id);

  const upsertUser = async (email, name, role, classNo) => {
    if (await User.findOne({ email })) return;
    await User.create({ school_id: school.id, name, email, password_hash: hash, role, class_no: classNo });
  };
  await upsertUser('teacher@school.edu', 'Ms. R. Mohanty', 'teacher', null);
  await upsertUser('rupa@school.edu', 'Rupa Hembram', 'student', 5);
  await upsertUser('sita@school.edu', 'Sita Tudu', 'student', 5);
  await upsertUser('mahesh@school.edu', 'Mahesh Murmu', 'student', 5);

  const lessons = {
    'Water Cycle': [
      ['Introduction', 'Water moves between the earth, the sky and back again. This journey is called the water cycle.'],
      ['Evaporation', 'The sun heats water in rivers and seas. It turns into vapour and rises into the air.'],
      ['Condensation', 'High in the sky the vapour cools and forms tiny droplets. Together they make clouds.'],
      ['Precipitation', 'When clouds hold too much water it falls as rain, hail or snow.'],
      ['Quiz', 'Let us check what we learned about the water cycle.']
    ],
    'Fractions': [
      ['What is a fraction?', 'A fraction shows equal parts of a whole, like one half of a chapati.'],
      ['Numerator and denominator', 'The top number counts the parts we have; the bottom number counts the equal parts in the whole.'],
      ['Comparing fractions', 'Same denominator: the bigger numerator wins. Otherwise cut the whole into equal pieces first.'],
      ['Practice', 'Try shading 2/3 of a circle, then say what fraction is left.']
    ],
    'Our Environment': [
      ['Living and non-living', 'Look around: plants, animals and people are living; stones, water and air are not.'],
      ['Our local surroundings', 'The forest, ponds and fields give us food, water and shade.'],
      ['Care and conservation', 'Plant trees, save water and keep our surroundings clean.']
    ],
    'Plants Around Us': [
      ['Parts of a plant', 'Roots, stem, leaves, flowers and fruit each do a different job.'],
      ['Leaves make food', 'Leaves use sunlight, water and air to make food for the plant.'],
      ['Plants give us things', 'Food, medicine, wood and shade all come from plants.']
    ]
  };
  const questions = {
    'Water Cycle': [
      ['What is the main source of water on Earth?', ['Rain', 'Sun', 'Wind', 'Soil'], 0],
      ['What makes water rise as vapour?', ['Cold', 'Heat of the sun', 'Wind', 'Moon'], 1],
      ['Clouds are formed by which process?', ['Evaporation', 'Precipitation', 'Condensation', 'Melting'], 2],
      ['Rain, hail and snow are called?', ['Precipitation', 'Evaporation', 'Collection', 'Vapour'], 0]
    ],
    'Fractions': [
      ['In 3/5, which number is the denominator?', ['3', '5', '8', '2'], 1],
      ['Which fraction is the biggest?', ['1/2', '1/4', '1/8', '1/3'], 0],
      ['2/4 is the same as?', ['1/2', '2/2', '4/2', '1/4'], 0]
    ]
  };
  const modulesDef = [
    { class_no: 5, subject: 'Science', title: 'Water Cycle', chapter_no: 1, sort_order: 1 },
    { class_no: 5, subject: 'Science', title: 'Plants Around Us', chapter_no: 2, sort_order: 2 },
    { class_no: 6, subject: 'Maths', title: 'Fractions', chapter_no: 1, sort_order: 1 },
    { class_no: 4, subject: 'EVS', title: 'Our Environment', chapter_no: 1, sort_order: 1 }
  ];
  for (const def of modulesDef) {
    let m = await Module.findOne({ class_no: def.class_no, subject: def.subject, title: def.title });
    if (!m) m = await Module.create(def);
    if (!await Lesson.countDocuments({ module_id: m.id })) {
      const list = lessons[def.title] || [];
      for (let i = 0; i < list.length; i++) {
        await Lesson.create({ module_id: m.id, position: i + 1, title: list[i][0], content: list[i][1] });
      }
    }
    if (!await Question.countDocuments({ module_id: m.id })) {
      for (const [p, o, a] of questions[def.title] || []) {
        await Question.create({ module_id: m.id, prompt: p, options: o, answer: a });
      }
    }
  }

  const classSubjects = [
    ['Class 4', 'EVS'], ['Class 5', 'Science'], ['Class 5', 'Maths'],
    ['Class 6', 'Maths'], ['Class 6', 'Science']
  ];
  for (const [className, subjectName] of classSubjects) {
    let cls = await Class.findOne({ school_id: school.id, name: className });
    if (!cls) cls = await Class.create({ school_id: school.id, name: className });
    let subj = await Subject.findOne({ school_id: school.id, name: subjectName });
    if (!subj) subj = await Subject.create({
      school_id: school.id, name: subjectName,
      code: subjectName.toLowerCase().replace(/[^a-z0-9]+/g, '-')
    });
    if (!await ClassSubject.findOne({ class_id: cls.id, subject_id: subj.id })) {
      await ClassSubject.create({ class_id: cls.id, subject_id: subj.id });
    }
  }

  console.log('Seeded. Login: School ID GOV-TW-0142 / teacher123 (change this password before deploying)');
  const { seedCurriculum } = require('./curriculum');
  const report = await seedCurriculum(school.id);
  console.log('Curriculum:', report);
  if (mem) await mem.stop({ doCleanup: false });
  await mongoose.disconnect();
  process.exit(0);
})().catch(async e => {
  console.error(e);
  process.exit(1);
});
