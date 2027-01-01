const mongoose = require('mongoose');
const { Schema } = mongoose;

/* Auto-increment counter so documents keep the numeric `id` the API has always returned. */
const Counter = mongoose.models.Counter ||
  mongoose.model('Counter', new Schema({ _id: String, seq: { type: Number, default: 0 } }, { versionKey: false }));

async function nextId(name) {
  const doc = await Counter.findByIdAndUpdate(name, { $inc: { seq: 1 } }, { new: true, upsert: true }).lean();
  return doc.seq;
}

const schemaOpts = {
  versionKey: false,
  timestamps: false,
  toJSON: {
    transform: (_doc, ret) => {
      delete ret._id;
      delete ret.password_hash;
      return ret;
    }
  }
};

function model(name, definition) {
  if (mongoose.models[name]) return mongoose.models[name];
  const schema = new Schema({ id: { type: Number, unique: true, index: true }, ...definition }, schemaOpts);
  schema.pre('validate', async function () {
    if (this.id == null) this.id = await nextId(name);
  });
  return mongoose.model(name, schema);
}

const School = model('School', {
  code: { type: String, required: true, unique: true },
  name: { type: String, required: true },
  languages: { type: [String], default: ['Santali', 'Ho', 'Mundari', 'Kui'] },
  voice_enabled: { type: Boolean, default: true },
  subtitles: { type: Boolean, default: true },
  password_hash: String
});

const User = model('User', {
  school_id: { type: Number, index: true },
  name: { type: String, required: true },
  email: { type: String, required: true, unique: true },
  password_hash: { type: String, required: true },
  role: { type: String, enum: ['teacher', 'student', 'admin'], required: true },
  class_no: Number,
  created_at: { type: Date, default: Date.now }
});

const Module = model('Module', {
  class_no: { type: Number, required: true, index: true },
  subject: { type: String, required: true },
  title: { type: String, required: true },
  chapter_no: Number,
  sort_order: { type: Number, default: 0 }
});

const Lesson = model('Lesson', {
  module_id: { type: Number, index: true },
  position: { type: Number, required: true },
  title: { type: String, required: true },
  content: { type: String, default: '' },
  odia_content: { type: String, default: '' },
  ol_chiki_content: { type: String, default: '' },
  translation_provider: { type: String, default: '' },
  santali_audio_key: { type: String, default: '' },
  santali_audio_name: { type: String, default: '' },
  santali_audio_mime: { type: String, default: '' }
});

const Question = model('Question', {
  module_id: { type: Number, index: true },
  prompt: { type: String, required: true },
  options: { type: [String], required: true },
  answer: { type: Number, required: true }
});

const Classroom = model('Classroom', {
  school_id: Number,
  teacher_id: Number,
  class_no: { type: Number, required: true },
  subject: { type: String, required: true },
  module_id: Number,
  topic_ids: [Number],
  language: { type: String, required: true },
  presenter: { type: String, default: 'female' },
  status: { type: String, enum: ['draft', 'scheduled', 'live', 'ended'], default: 'draft' },
  scheduled_for: Date,
  created_at: { type: Date, default: Date.now }
});

const Session = model('Session', {
  classroom_id: { type: Number, index: true },
  started_at: { type: Date, default: Date.now },
  ended_at: Date,
  current_lesson: { type: Number, default: 1 },
  paused: { type: Boolean, default: false }
});

const Interaction = model('Interaction', {
  session_id: { type: Number, index: true },
  user_id: Number,
  kind: String,
  question: String,
  answer: String,
  language: String,
  created_at: { type: Date, default: Date.now }
});

const Attempt = model('Attempt', {
  user_id: { type: Number, index: true },
  module_id: { type: Number, index: true },
  classroom_id: Number,
  score: { type: Number, required: true },
  total: { type: Number, required: true },
  created_at: { type: Date, default: Date.now }
});

/* ---------- Master management ---------- */
const Class = model('Class', {
  school_id: { type: Number, required: true, index: true },
  name: { type: String, required: true },
  last_used_at: Date,
  use_count: { type: Number, default: 0 },
  created_at: { type: Date, default: Date.now }
});
Class.schema.index({ school_id: 1, name: 1 });

const Subject = model('Subject', {
  school_id: { type: Number, required: true, index: true },
  name: { type: String, required: true },
  odia_name: String,
  code: String,
  category: String,
  description: String,
  textbook: String,
  active: { type: Boolean, default: true },
  last_used_at: Date,
  use_count: { type: Number, default: 0 },
  created_at: { type: Date, default: Date.now }
});
Subject.schema.index({ school_id: 1, name: 1 });
Subject.schema.index({ school_id: 1, active: 1, category: 1 });

const ClassSubject = model('ClassSubject', {
  class_id: { type: Number, required: true, index: true },
  subject_id: { type: Number, required: true, index: true },
  cover_image: String,
  sort_order: { type: Number, default: 0 },
  academic_year: String,
  is_mandatory: { type: Boolean, default: true },
  is_language_option: { type: Boolean, default: false },
  active: { type: Boolean, default: true },
  textbook: String
});
ClassSubject.schema.index({ class_id: 1, subject_id: 1 }, { unique: true });
ClassSubject.schema.index({ subject_id: 1, active: 1 });

const Book = model('Book', {
  school_id: { type: Number, required: true, index: true },
  class_subject_id: { type: Number, required: true, index: true },
  title: { type: String, required: true },
  author: String,
  edition: String,
  year: String,
  file_key: { type: String, required: true },
  file_name: { type: String, required: true },
  file_size: { type: Number, required: true },
  page_count: Number,
  uploaded_by: Number,
  created_at: { type: Date, default: Date.now },
  // Model 2 (textbook OCR + chapter extraction + AI teaching) state
  model2_book_id: String,
  model2_status: { type: String, default: 'none' },
  model2_ocr_lang: String,
  model2_error: String,
  model2_outline: { type: [Schema.Types.Mixed], default: [] },
  model2_prepared_chapters: { type: [Number], default: [] },
  model2_imported_modules: { type: Schema.Types.Mixed, default: {} },
  model2_updated_at: Date
});

const MasterHistory = model('MasterHistory', {
  school_id: { type: Number, required: true, index: true },
  user_id: Number,
  action: { type: String, required: true },
  entity_type: { type: String, required: true },
  entity_name: { type: String, required: true },
  class_name: String,
  details: { type: Schema.Types.Mixed, default: {} },
  created_at: { type: Date, default: Date.now }
});

/* ---------- Santali AI Teacher (foundation) ---------- */
const AiLessonContent = model('AiLessonContent', {
  school_id: { type: Number, required: true, index: true },
  class_id: { type: Number, required: true, index: true },
  class_subject_id: { type: Number, required: true, index: true },
  module_id: { type: Number, required: true, index: true },
  lesson_id: { type: Number, required: true, index: true },
  title: { type: String, required: true },
  language: { type: String, default: 'Santali' },
  script: { type: String, default: 'Ol Chiki' },
  difficulty: { type: String, enum: ['easy', 'medium', 'hard'], default: 'easy' },
  introduction_ol_chiki: { type: String, default: '' },
  explanation_ol_chiki: { type: String, default: '' },
  examples: { type: [String], default: [] },
  practice_questions: { type: [Schema.Types.Mixed], default: [] }, // {prompt_ol_chiki, expected_answers[], hint_ol_chiki}
  final_assessment: { type: [Schema.Types.Mixed], default: [] },
  approved: { type: Boolean, default: false },
  created_by: Number,
  updated_by: Number,
  created_at: { type: Date, default: Date.now },
  updated_at: { type: Date, default: Date.now }
});
AiLessonContent.schema.index({ school_id: 1, class_subject_id: 1, module_id: 1, lesson_id: 1 }, { unique: true });
AiLessonContent.schema.index({ school_id: 1, approved: 1 });

const AiLessonSession = model('AiLessonSession', {
  school_id: { type: Number, required: true, index: true },
  user_id: { type: Number, required: true, index: true },
  content_id: { type: Number, required: true, index: true },
  class_id: Number,
  class_subject_id: Number,
  module_id: Number,
  lesson_id: Number,
  status: { type: String, enum: ['active', 'completed', 'abandoned'], default: 'active' },
  stage: { type: String, default: 'introduction' }, // introduction|explanation|check|correction|practice|assessment|completed
  state: { type: Schema.Types.Mixed, default: {} }, // teaching state machine
  started_at: { type: Date, default: Date.now },
  updated_at: { type: Date, default: Date.now },
  completed_at: Date
});
AiLessonSession.schema.index({ school_id: 1, user_id: 1, created_at: -1 });

const AiLessonMessage = model('AiLessonMessage', {
  school_id: { type: Number, required: true, index: true },
  session_id: { type: Number, required: true, index: true },
  user_id: { type: Number, index: true },
  role: { type: String, enum: ['teacher', 'student', 'system'], required: true },
  stage: String,
  text: { type: String, default: '' },
  meta: { type: Schema.Types.Mixed, default: {} },
  created_at: { type: Date, default: Date.now }
});
AiLessonMessage.schema.index({ session_id: 1, id: 1 });

/* ---------- Model 2 interactive teaching sessions (school-scoped) ---------- */
const Model2Session = model('Model2Session', {
  school_id: { type: Number, required: true, index: true },
  user_id: { type: Number, required: true, index: true },
  book_id: { type: Number, required: true, index: true },
  model2_book_id: { type: String, required: true },
  model2_session_id: { type: String, required: true, index: true },
  chapter_number: { type: Number, required: true },
  chapter_title: { type: String, default: '' },
  language: { type: String, default: 'en' },
  module_id: Number,
  status: { type: String, enum: ['active', 'finished'], default: 'active' },
  created_at: { type: Date, default: Date.now },
  updated_at: { type: Date, default: Date.now }
});
Model2Session.schema.index({ school_id: 1, updated_at: -1 });

/* ---------- Compound indexes for the hot query paths ---------- */
User.schema.index({ school_id: 1, role: 1 });
Classroom.schema.index({ school_id: 1, created_at: -1 });
Classroom.schema.index({ teacher_id: 1, status: 1 });
Session.schema.index({ classroom_id: 1, ended_at: 1 });
Attempt.schema.index({ module_id: 1, created_at: -1 });
Attempt.schema.index({ user_id: 1, created_at: -1 });
Book.schema.index({ school_id: 1, created_at: -1 });
MasterHistory.schema.index({ school_id: 1, created_at: -1 });
Module.schema.index({ class_no: 1, subject: 1 });
Interaction.schema.index({ session_id: 1, id: 1 });

module.exports = {
  Counter, nextId,
  School, User, Module, Lesson, Question, Classroom, Session, Interaction, Attempt,
  Class, Subject, ClassSubject, Book, MasterHistory,
  AiLessonContent, AiLessonSession, AiLessonMessage,
  Model2Session
};
