import {randomUUID, randomBytes} from 'node:crypto';
import {requireEducator} from './teacher-exams.mjs';
import {digest, HttpError, text} from './security.mjs';

const fail = (status, message) => { throw new HttpError(status, message); };
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const shuffle = items => {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
};
const codeOf = () => randomBytes(6).toString('base64url').replace(/[-_]/g, 'A').slice(0, 8).toUpperCase();
const statusOf = (publication, now = Date.now()) => {
  if (!publication.active) return 'closed';
  if (publication.start_at && publication.start_at > now) return 'scheduled';
  if (publication.end_at && publication.end_at <= now) return 'closed';
  return 'open';
};
const publicPublication = p => ({
  code: p.code,
  durationMinutes: p.duration_minutes,
  shuffleQuestions: !!p.shuffle_questions,
  shuffleOptions: !!p.shuffle_options,
  showResults: !!p.show_results,
  integrityMonitoring: !!p.integrity_monitoring,
  startsAt: p.start_at || null,
  endsAt: p.end_at || null,
  active: !!p.active,
  created: p.created,
  updated: p.updated
});
function presentationFor(exam, publication) {
  let order = exam.questions.map((_, index) => index);
  if (publication.shuffle_questions) order = shuffle(order);
  return order.map(index => {
    const question = exam.questions[index];
    const item = {id: index, type: question.type, prompt: question.prompt, skill: question.skill || '', cognitiveLevel: question.cognitiveLevel || 'apply', points: question.points ?? 1};
    if (question.type === 'choice') {
      let options = question.options.map((label, optionId) => ({id: optionId, label}));
      if (publication.shuffle_options) options = shuffle(options);
      item.options = options;
    }
    return item;
  });
}
function normalizeFillAnswer(value) {
  return String(value ?? '').normalize('NFKC').toLocaleLowerCase('fa')
    .replace(/[ي]/g, 'ی').replace(/[ك]/g, 'ک').replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[\s\p{P}]+/gu, ' ').trim();
}
function scoreFor(exam, answers) {
  let autoScore = 0;
  let shortCount = 0;
  const cleanAnswers = {};
  exam.questions.forEach((question, index) => {
    const raw = answers[String(index)];
    if (question.type === 'choice') {
      if (raw && typeof raw === 'object' && Number.isInteger(raw.choiceId) && raw.choiceId >= 0 && raw.choiceId < 4) {
        cleanAnswers[String(index)] = {type: 'choice', choiceId: raw.choiceId};
        if (raw.choiceId === question.correctIndex) autoScore += Number(question.points ?? 1);
      } else {
        cleanAnswers[String(index)] = null;
      }
    } else if (question.type === 'boolean') {
      const value = typeof raw === 'boolean' ? raw : object(raw) && typeof raw.value === 'boolean' ? raw.value : null;
      cleanAnswers[String(index)] = value;
      if (value !== null && value === question.correctValue) autoScore += Number(question.points ?? 1);
    } else {
      const value = typeof raw === 'string' ? raw.trim() : '';
      if (value.length > 2000) fail(400, 'پاسخ بیش از اندازه طولانی است.');
      cleanAnswers[String(index)] = value;
      if (question.type === 'fill' && value && normalizeFillAnswer(value) === normalizeFillAnswer(question.answer)) autoScore += Number(question.points ?? 1);
      if (question.type === 'short') shortCount++;
    }
  });
  return {autoScore, shortCount, cleanAnswers};
}
function studentResult(row, publication) {
  if (!publication.show_results || !row.submitted_at) return null;
  const needsReview = row.status === 'needs_review';
  const total = Number(row.auto_score || 0) + Number(row.manual_score || 0);
  return {
    autoScore: Number(row.auto_score || 0),
    manualScore: Number(row.manual_score || 0),
    maxScore: Number(row.max_score || 0),
    percent: needsReview ? null : Math.round(total / Math.max(1, Number(row.max_score || 0)) * 100),
    needsReview,
    submittedAt: row.submitted_at
  };
}
export function onlineExams(db) {
  db.exec(
    "CREATE TABLE IF NOT EXISTS exam_publications(" +
    "id TEXT PRIMARY KEY, exam_id TEXT NOT NULL UNIQUE REFERENCES teacher_exams(id) ON DELETE CASCADE," +
    "owner INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, code TEXT NOT NULL UNIQUE," +
    "duration_minutes INTEGER NOT NULL DEFAULT 0, shuffle_questions INTEGER NOT NULL DEFAULT 0," +
    "shuffle_options INTEGER NOT NULL DEFAULT 0, show_results INTEGER NOT NULL DEFAULT 1," +
    "start_at INTEGER, end_at INTEGER, exam_body TEXT, integrity_monitoring INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1," +
    "created INTEGER NOT NULL, updated INTEGER NOT NULL);" +
    "CREATE INDEX IF NOT EXISTS exam_publications_owner ON exam_publications(owner, updated);" +
    "CREATE TABLE IF NOT EXISTS exam_submissions(" +
    "id TEXT PRIMARY KEY, publication_id TEXT NOT NULL REFERENCES exam_publications(id) ON DELETE CASCADE," +
    "access_hash TEXT NOT NULL UNIQUE, student_name TEXT NOT NULL, class_name TEXT NOT NULL DEFAULT ''," +
    "started_at INTEGER NOT NULL, deadline_at INTEGER, submitted_at INTEGER," +
    "presentation TEXT NOT NULL, answers TEXT NOT NULL DEFAULT '{}', manual_scores TEXT NOT NULL DEFAULT '{}'," +
    "auto_score REAL NOT NULL DEFAULT 0, manual_score REAL NOT NULL DEFAULT 0, max_score INTEGER NOT NULL," +
    "status TEXT NOT NULL DEFAULT 'in_progress', elapsed_seconds INTEGER NOT NULL DEFAULT 0, last_activity INTEGER NOT NULL DEFAULT 0);" +
    "CREATE INDEX IF NOT EXISTS exam_submissions_publication ON exam_submissions(publication_id, submitted_at);" +
    "CREATE TABLE IF NOT EXISTS exam_integrity_events(" +
    "id TEXT PRIMARY KEY, publication_id TEXT NOT NULL REFERENCES exam_publications(id) ON DELETE CASCADE," +
    "submission_id TEXT NOT NULL REFERENCES exam_submissions(id) ON DELETE CASCADE," +
    "event_type TEXT NOT NULL CHECK(event_type IN ('tab_hidden','window_blur','connection_lost','connection_restored')), occurred_at INTEGER NOT NULL);" +
    "CREATE INDEX IF NOT EXISTS exam_integrity_submission ON exam_integrity_events(submission_id, occurred_at);" +
    "CREATE TABLE IF NOT EXISTS exam_recordings(" +
    "id TEXT PRIMARY KEY, publication_id TEXT NOT NULL REFERENCES exam_publications(id) ON DELETE CASCADE," +
    "submission_id TEXT NOT NULL UNIQUE REFERENCES exam_submissions(id) ON DELETE CASCADE," +
    "storage_path TEXT NOT NULL UNIQUE, mime_type TEXT NOT NULL DEFAULT 'video/webm'," +
    "size_bytes INTEGER NOT NULL DEFAULT 0, duration_seconds INTEGER," +
    "status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','uploading','ready','failed','deleted'))," +
    "created_at INTEGER NOT NULL, uploaded_at INTEGER);" +
    "CREATE INDEX IF NOT EXISTS exam_recordings_publication ON exam_recordings(publication_id, created_at DESC);"
  );
  const integritySchema = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='exam_integrity_events'").get()?.sql || '';
  if (!integritySchema.includes("'connection_lost'")) {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(
        "CREATE TABLE exam_integrity_events_next(" +
        "id TEXT PRIMARY KEY, publication_id TEXT NOT NULL REFERENCES exam_publications(id) ON DELETE CASCADE," +
        "submission_id TEXT NOT NULL REFERENCES exam_submissions(id) ON DELETE CASCADE," +
        "event_type TEXT NOT NULL CHECK(event_type IN ('tab_hidden','window_blur','connection_lost','connection_restored'))," +
        "occurred_at INTEGER NOT NULL);" +
        "INSERT INTO exam_integrity_events_next SELECT id,publication_id,submission_id,event_type,occurred_at FROM exam_integrity_events;" +
        "DROP TABLE exam_integrity_events;" +
        "ALTER TABLE exam_integrity_events_next RENAME TO exam_integrity_events;" +
        "CREATE INDEX IF NOT EXISTS exam_integrity_submission ON exam_integrity_events(submission_id, occurred_at);"
      );
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  const submissionColumns = db.prepare('PRAGMA table_info(exam_submissions)').all();
  if (!submissionColumns.some(column => column.name === 'last_activity')) {
    db.exec('ALTER TABLE exam_submissions ADD COLUMN last_activity INTEGER NOT NULL DEFAULT 0');
    db.exec('UPDATE exam_submissions SET last_activity=COALESCE(submitted_at,started_at) WHERE last_activity=0');
  }
  const publicationColumns = db.prepare('PRAGMA table_info(exam_publications)').all();
  if (!publicationColumns.some(column => column.name === 'exam_body')) db.exec('ALTER TABLE exam_publications ADD COLUMN exam_body TEXT');
  if (!publicationColumns.some(column => column.name === 'integrity_monitoring')) db.exec('ALTER TABLE exam_publications ADD COLUMN integrity_monitoring INTEGER NOT NULL DEFAULT 0');

  const loadPublication = (code) => {
    const row = db.prepare(
      "SELECT p.*, e.body AS legacy_exam_body, e.title AS exam_title, e.subject AS exam_subject, e.grade AS exam_grade " +
      "FROM exam_publications p JOIN teacher_exams e ON e.id=p.exam_id WHERE p.code=?"
    ).get(code);
    if (!row) fail(404, 'آزمون با این کد پیدا نشد.');
    if (!row.exam_body) row.exam_body = row.legacy_exam_body;
    return row;
  };
  const teacherExam = (id, user) => {
    const row = db.prepare('SELECT * FROM teacher_exams WHERE id=? AND owner=?').get(id, user.id);
    if (!row) fail(404, 'آزمون پیدا نشد.');
    return row;
  };

  return async (req, res, path, readJSON, send, rate) => {
    const done = (data, status = 200) => { send(res, status, data); return true; };

    if (path === '/api/exam-recordings' && req.method === 'GET') {
      const user = requireEducator(db, req);
      const sql = "SELECT r.id,r.mime_type AS mimeType,r.size_bytes AS sizeBytes," +
        "r.duration_seconds AS durationSeconds,r.status,r.created_at AS createdAt," +
        "p.code AS examCode,e.title AS examTitle,s.student_name AS studentName,s.class_name AS className " +
        "FROM exam_recordings r JOIN exam_publications p ON p.id=r.publication_id " +
        "JOIN teacher_exams e ON e.id=p.exam_id JOIN exam_submissions s ON s.id=r.submission_id " +
        "WHERE r.status<>'deleted' " +
        (user.role === 'admin' ? "" : "AND p.owner=? ") +
        "ORDER BY r.created_at DESC LIMIT 200";
      const recordings = user.role === 'admin' ? db.prepare(sql).all() : db.prepare(sql).all(user.id);
      return done({recordings, total: recordings.length});
    }

    const teacherMatch = path.match(/^\/api\/teacher-exams\/([0-9a-f-]{36})\/(publish|publication|results)(?:\/([0-9a-f-]{36})(?:\/(grade))?)?$/);
    if (teacherMatch) {
      const user = requireEducator(db, req);
      const [, examId, action, submissionId, gradeAction] = teacherMatch;
      const examRow = teacherExam(examId, user);
      const existingRow = db.prepare('SELECT p.*, e.body AS legacy_exam_body FROM exam_publications p JOIN teacher_exams e ON e.id=p.exam_id WHERE p.exam_id=? AND p.owner=?').get(examId, user.id);
      const existing = existingRow ? {...existingRow, exam_body: existingRow.exam_body || existingRow.legacy_exam_body} : null;

      if (action === 'publish' && req.method === 'POST') {
        const body = await readJSON(req, 8000);
        const duration = Number(body.durationMinutes ?? 0);
        if (!Number.isInteger(duration) || duration < 0 || duration > 180) fail(400, 'مدت آزمون باید از صفر تا ۱۸۰ دقیقه باشد.');
        const startsAt = body.startsAt == null || body.startsAt === '' ? null : Number(body.startsAt);
        const endsAt = body.endsAt == null || body.endsAt === '' ? null : Number(body.endsAt);
        if ((startsAt !== null && (!Number.isFinite(startsAt) || startsAt < 0)) ||
            (endsAt !== null && (!Number.isFinite(endsAt) || endsAt < 0)) ||
            (startsAt !== null && endsAt !== null && endsAt <= startsAt)) {
          fail(400, 'زمان شروع و پایان آزمون معتبر نیست.');
        }
        const now = Date.now();
        if (existing) {
          db.prepare(
            'UPDATE exam_publications SET duration_minutes=?,shuffle_questions=?,shuffle_options=?,show_results=?,start_at=?,end_at=?,exam_body=?,integrity_monitoring=?,active=1,updated=? WHERE id=? AND owner=?'
          ).run(duration, body.shuffleQuestions ? 1 : 0, body.shuffleOptions ? 1 : 0, body.showResults === false ? 0 : 1, startsAt, endsAt, examRow.body, body.integrityMonitoring ? 1 : 0, now, existing.id, user.id);
        } else {
          let code = codeOf();
          for (let tries = 0; tries < 4 && db.prepare('SELECT 1 FROM exam_publications WHERE code=?').get(code); tries++) code = codeOf();
          db.prepare(
            'INSERT INTO exam_publications(id,exam_id,owner,code,duration_minutes,shuffle_questions,shuffle_options,show_results,start_at,end_at,exam_body,integrity_monitoring,active,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,1,?,?)'
          ).run(randomUUID(), examId, user.id, code, duration, body.shuffleQuestions ? 1 : 0, body.shuffleOptions ? 1 : 0, body.showResults === false ? 0 : 1, startsAt, endsAt, examRow.body, body.integrityMonitoring ? 1 : 0, now, now);
        }
        const publication = db.prepare('SELECT * FROM exam_publications WHERE exam_id=? AND owner=?').get(examId, user.id);
        return done({publication: publicPublication(publication), url: '/take-exam/?code=' + publication.code});
      }

      if (action === 'publication' && req.method === 'GET') {
        const publication = existing || null;
        const total = publication ? db.prepare("SELECT count(*) AS n FROM exam_submissions WHERE publication_id=? AND status<>'in_progress'").get(publication.id).n : 0;
        return done({publication: publication ? publicPublication(publication) : null, submissions: total});
      }
      if (action === 'publication' && req.method === 'PUT') {
        if (!existing) fail(404, 'این آزمون هنوز منتشر نشده است.');
        const body = await readJSON(req, 4000);
        if (typeof body.active !== 'boolean') fail(400, 'وضعیت انتشار معتبر نیست.');
        db.prepare('UPDATE exam_publications SET active=?,updated=? WHERE id=? AND owner=?').run(body.active ? 1 : 0, Date.now(), existing.id, user.id);
        return done({ok: true, active: body.active});
      }
      if (action === 'results' && req.method === 'GET' && !submissionId) {
        if (!existing) return done({results: [], total: 0, active: [], analysis: []});
        const rows = db.prepare(
          "SELECT s.id,s.student_name,s.class_name,s.submitted_at,s.auto_score,s.manual_score,s.max_score,s.status,s.elapsed_seconds," +
          "(SELECT count(*) FROM exam_integrity_events i WHERE i.submission_id=s.id) AS integrity_events " +
          "FROM exam_submissions s WHERE s.publication_id=? AND s.status<>'in_progress' ORDER BY s.submitted_at DESC LIMIT 300"
        ).all(existing.id);
        const active = db.prepare(
          "SELECT s.id,s.student_name,s.class_name,s.started_at,s.last_activity," +
          "(SELECT count(*) FROM exam_integrity_events i WHERE i.submission_id=s.id) AS integrity_events " +
          "FROM exam_submissions s WHERE s.publication_id=? AND s.status='in_progress' ORDER BY s.last_activity DESC LIMIT 300"
        ).all(existing.id);
        const answerRows = db.prepare("SELECT answers FROM exam_submissions WHERE publication_id=? AND status<>'in_progress' ORDER BY submitted_at DESC LIMIT 300").all(existing.id);
        const exam = JSON.parse(existing.exam_body || examRow.body);
        const analysis = answerRows.length ? exam.questions.map((question,index) => {
          let answered=0,correct=0;
          for(const row of answerRows){
            const answers=JSON.parse(row.answers||'{}');
            const answer=answers[String(index)];
            const hasAnswer=question.type==='choice'
              ? !!answer&&Number.isInteger(answer.choiceId)
              : question.type==='boolean' ? typeof answer==='boolean'
              : typeof answer==='string'&&answer.trim().length>0;
            if(hasAnswer)answered++;
            if(question.type==='choice'&&answer?.choiceId===question.correctIndex)correct++;
            if(question.type==='boolean'&&answer===question.correctValue)correct++;
            if(question.type==='fill'&&hasAnswer&&normalizeFillAnswer(answer)===normalizeFillAnswer(question.answer))correct++;
          }
          return {index,prompt:question.prompt,type:question.type,skill:question.skill||'',submitted:answerRows.length,answered,correct,
            accuracy:question.type==='short'?null:Math.round(correct/Math.max(1,answerRows.length)*100)};
        }) : [];
        return done({results: rows, total: rows.length, active, analysis});
      }
      if (action === 'results' && req.method === 'GET' && submissionId && !gradeAction) {
        if (!existing) fail(404, 'لینک آزمون پیدا نشد.');
        const row = db.prepare('SELECT * FROM exam_submissions WHERE id=? AND publication_id=?').get(submissionId, existing.id);
        if (!row || row.status === 'in_progress') fail(404, 'پاسخ ثبت‌شده پیدا نشد.');
        const exam = JSON.parse(existing.exam_body || examRow.body);
        const answers = JSON.parse(row.answers || '{}');
        const manualScores = JSON.parse(row.manual_scores || '{}');
        const integrityEvents = db.prepare('SELECT event_type,occurred_at FROM exam_integrity_events WHERE submission_id=? ORDER BY occurred_at ASC LIMIT 500').all(row.id);
        const questions = exam.questions.map((q, index) => ({
          index, type: q.type, prompt: q.prompt, skill: q.skill || '', cognitiveLevel: q.cognitiveLevel || 'apply',
          answer: q.type === 'choice' ? answers[String(index)]?.choiceId ?? null : answers[String(index)] ?? '',
          options: q.type === 'choice' ? q.options : null,
          correctIndex: q.type === 'choice' ? q.correctIndex : null,
          correctValue: q.type === 'boolean' ? q.correctValue : null,
          expectedAnswer: q.type === 'short' || q.type === 'fill' ? q.answer : null,
          points: Number(q.points ?? 1),
          isCorrect: q.type === 'choice'
            ? answers[String(index)]?.choiceId === q.correctIndex
            : q.type === 'boolean'
              ? answers[String(index)] === q.correctValue
              : q.type === 'fill'
                ? !!answers[String(index)] && normalizeFillAnswer(answers[String(index)]) === normalizeFillAnswer(q.answer)
                : null,
          manualScore: Object.hasOwn(manualScores, String(index)) ? manualScores[String(index)] : null,
          explanation: q.explanation || ''
        }));
        return done({
          submission: {
            id: row.id, studentName: row.student_name, className: row.class_name,
            submittedAt: row.submitted_at, elapsedSeconds: row.elapsed_seconds,
            autoScore: row.auto_score, manualScore: row.manual_score, maxScore: row.max_score,
            status: row.status, integrityEvents, questions
          }
        });
      }
      if (action === 'results' && req.method === 'POST' && submissionId && gradeAction === 'grade') {
        if (!existing) fail(404, 'لینک آزمون پیدا نشد.');
        rate.check('exam-grade:' + user.id, 60);
        const row = db.prepare('SELECT * FROM exam_submissions WHERE id=? AND publication_id=?').get(submissionId, existing.id);
        if (!row || row.status === 'in_progress') fail(404, 'پاسخ ثبت‌شده پیدا نشد.');
        const exam = JSON.parse(existing.exam_body || examRow.body);
        const body = await readJSON(req, 12000);
        if (!object(body.manualScores)) fail(400, 'نمره‌های تشریحی معتبر نیستند.');
        const shortIndexes = exam.questions.map((q, i) => q.type === 'short' ? i : -1).filter(i => i >= 0);
        const scores = {};
        for (const index of shortIndexes) {
          const value = body.manualScores[String(index)];
          if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > Number(exam.questions[index].points ?? 1) || Math.abs(value * 4 - Math.round(value * 4)) > 1e-8) fail(400, 'نمره باید بین صفر و بارم سؤال و با گام ۰٫۲۵ باشد.');
          scores[String(index)] = value;
        }
        const manualScore = Object.values(scores).reduce((sum, value) => sum + value, 0);
        db.prepare('UPDATE exam_submissions SET manual_scores=?,manual_score=?,status=? WHERE id=? AND publication_id=?')
          .run(JSON.stringify(scores), manualScore, 'graded', row.id, existing.id);
        return done({ok: true, manualScore, autoScore: row.auto_score, maxScore: row.max_score, percent: Math.round((Number(row.auto_score) + manualScore) / Math.max(1, Number(row.max_score)) * 100)});
      }
      return done({error: 'مسیر نتیجهٔ آزمون پیدا نشد.'}, 404);
    }

    const publicMatch = path.match(/^\/api\/exams\/([A-Z0-9]{8})(?:\/(start|submit|attempt|integrity|heartbeat))?$/);
    if (!publicMatch) return false;
    const [, rawCode, action] = publicMatch;
    const publicationRow = loadPublication(rawCode.toUpperCase());
    const publicExam = JSON.parse(publicationRow.exam_body);
    const status = statusOf(publicationRow);
    const metadata = {
      title: publicationRow.exam_title, subject: publicationRow.exam_subject, grade: publicationRow.exam_grade,
      count: publicExam.questions.length, durationMinutes: publicationRow.duration_minutes,
      startsAt: publicationRow.start_at || null, endsAt: publicationRow.end_at || null,
      state: status, showResults: !!publicationRow.show_results,
      integrityMonitoring: !!publicationRow.integrity_monitoring
    };
    const studentToken = String(req.headers['x-exam-attempt'] || '');
    const attempt = studentToken.length >= 30 && studentToken.length <= 120
      ? db.prepare('SELECT * FROM exam_submissions WHERE publication_id=? AND access_hash=?').get(publicationRow.id, digest(studentToken))
      : null;

    if (!action && req.method === 'GET') {
      return done({exam: metadata, message: status === 'scheduled' ? 'این آزمون هنوز آغاز نشده است.' : status === 'closed' ? 'مهلت شرکت در آزمون پایان یافته است.' : ''});
    }
    if (action === 'start' && req.method === 'POST') {
      rate.check('exam-start:' + (req.socket.remoteAddress || 'unknown'), 12);
      if (status !== 'open') fail(status === 'scheduled' ? 423 : 410, status === 'scheduled' ? 'زمان شرکت در آزمون هنوز نرسیده است.' : 'مهلت شرکت در این آزمون پایان یافته است.');
      const body = await readJSON(req, 8000);
      const studentName = text(body.studentName, 2, 80, 'نام نمایشی');
      const className = typeof body.className === 'string' ? text(body.className, 0, 50, 'نام کلاس') : '';
      const now = Date.now();
      let deadlineAt = publicationRow.duration_minutes ? now + publicationRow.duration_minutes * 60000 : null;
      if (publicationRow.end_at && (!deadlineAt || publicationRow.end_at < deadlineAt)) deadlineAt = publicationRow.end_at;
      const token = randomBytes(32).toString('base64url');
      const id = randomUUID();
      const presentation = presentationFor(publicExam, publicationRow);
      const maxScore = publicExam.questions.reduce((sum, question) => sum + Number(question.points ?? 1), 0);
      db.prepare('INSERT INTO exam_submissions(id,publication_id,access_hash,student_name,class_name,started_at,deadline_at,presentation,max_score,status) VALUES(?,?,?,?,?,?,?,?,?,?)')
        .run(id, publicationRow.id, digest(token), studentName, className, now, deadlineAt, JSON.stringify(presentation), maxScore, 'in_progress');
      db.prepare('UPDATE exam_submissions SET last_activity=? WHERE id=?').run(now, id);
      return done({attemptToken: token, startedAt: now, deadlineAt, exam: {...metadata, questions: presentation}}, 201);
    }
    if (action === 'attempt' && req.method === 'GET') {
      if (!attempt) fail(401, 'جلسهٔ آزمون پیدا نشد؛ کد را دوباره وارد کن.');
      const presentation = JSON.parse(attempt.presentation);
      return done({
        submitted: !!attempt.submitted_at,
        deadlineAt: attempt.deadline_at,
        startedAt: attempt.started_at,
        exam: {...metadata, questions: presentation},
        result: studentResult(attempt, publicationRow),
        answers: JSON.parse(attempt.answers || '{}')
      });
    }
    if (action === 'attempt' && req.method === 'PUT') {
      if (!attempt) fail(401, 'جلسهٔ آزمون پیدا نشد؛ کد را دوباره وارد کن.');
      if (attempt.submitted_at) fail(409, 'پاسخ‌های این آزمون قبلاً ثبت نهایی شده‌اند.');
      const now = Date.now();
      if (attempt.deadline_at && now > attempt.deadline_at + 60000) fail(410, 'مهلت ذخیرهٔ پاسخ‌ها پایان یافته است.');
      rate.check('exam-autosave:' + (req.socket.remoteAddress || 'unknown'), 60);
      const body = await readJSON(req, 30000);
      if (!object(body.answers)) fail(400, 'ساختار پاسخ‌ها معتبر نیست.');
      const scored = scoreFor(publicExam, body.answers);
      db.prepare('UPDATE exam_submissions SET answers=?,last_activity=? WHERE id=? AND submitted_at IS NULL')
        .run(JSON.stringify(scored.cleanAnswers), now, attempt.id);
      return done({ok: true, savedAt: now});
    }
    if (action === 'integrity' && req.method === 'POST') {
      if (!attempt) fail(401, 'جلسهٔ آزمون معتبر نیست.');
      if (!publicationRow.integrity_monitoring) fail(403, 'گزارش تمرکز برای این آزمون فعال نیست.');
      if (attempt.submitted_at) fail(409, 'آزمون ثبت نهایی شده است.');
      const now = Date.now();
      if (attempt.deadline_at && now > attempt.deadline_at + 60000) fail(410, 'مهلت آزمون پایان یافته است.');
      rate.check('exam-integrity:' + (req.socket.remoteAddress || 'unknown'), 30);
      const body = await readJSON(req, 2000);
      const allowed = new Set(['tab_hidden','window_blur','connection_lost','connection_restored']);
      const events = Array.isArray(body.events) ? body.events : [body.type];
      if (!events.length || events.length > 3 || events.some(type => !allowed.has(type))) fail(400, 'نوع رخداد تمرکز معتبر نیست.');
      const insert = db.prepare(
        'INSERT INTO exam_integrity_events(id,publication_id,submission_id,event_type,occurred_at) ' +
        'SELECT ?,?,?,?,? WHERE NOT EXISTS (' +
        'SELECT 1 FROM exam_integrity_events WHERE submission_id=? AND event_type=? AND occurred_at>?)'
      );
      let accepted = 0;
      for (const type of events) {
        const result = insert.run(randomUUID(), publicationRow.id, attempt.id, type, now, attempt.id, type, now - 4000);
        accepted += result.changes;
      }
      db.prepare('UPDATE exam_submissions SET last_activity=? WHERE id=? AND submitted_at IS NULL').run(now, attempt.id);
      return done({ok: true, accepted, recordedAt: now}, 202);
    }
    if (action === 'heartbeat' && req.method === 'POST') {
      if (!attempt) fail(401, 'جلسهٔ آزمون معتبر نیست.');
      if (attempt.submitted_at) fail(409, 'آزمون ثبت نهایی شده است.');
      const now = Date.now();
      if (attempt.deadline_at && now > attempt.deadline_at + 60000) fail(410, 'مهلت آزمون پایان یافته است.');
      rate.check('exam-heartbeat:' + (req.socket.remoteAddress || 'unknown'), 10);
      const update = db.prepare('UPDATE exam_submissions SET last_activity=? WHERE id=? AND submitted_at IS NULL').run(now, attempt.id);
      if (!update.changes) fail(409, 'جلسهٔ آزمون بسته شده است.');
      return done({ok: true, lastActivity: now});
    }
    if (action === 'submit' && req.method === 'POST') {
      rate.check('exam-submit:' + (req.socket.remoteAddress || 'unknown'), 18);
      if (!attempt) fail(401, 'جلسهٔ آزمون معتبر نیست؛ آزمون را دوباره آغاز کن.');
      if (attempt.submitted_at) return done({ok: true, submitted: true, result: studentResult(attempt, publicationRow)});
      const now = Date.now();
      if (attempt.deadline_at && now > attempt.deadline_at + 60000) fail(410, 'مهلت ثبت پاسخ پایان یافته است؛ با آموزگار هماهنگ کن.');
      const body = await readJSON(req, 30000);
      if (!object(body.answers)) fail(400, 'ساختار پاسخ‌ها معتبر نیست.');
      const scored = scoreFor(publicExam, body.answers);
      const elapsed = Math.max(0, Math.min(86400, Math.floor((now - attempt.started_at) / 1000)));
      const status = scored.shortCount ? 'needs_review' : 'graded';
      db.prepare('UPDATE exam_submissions SET submitted_at=?,answers=?,auto_score=?,manual_score=0,manual_scores=?,status=?,elapsed_seconds=?,last_activity=? WHERE id=? AND submitted_at IS NULL')
        .run(now, JSON.stringify(scored.cleanAnswers), scored.autoScore, '{}', status, elapsed, now, attempt.id);
      const updated = db.prepare('SELECT * FROM exam_submissions WHERE id=?').get(attempt.id);
      return done({ok: true, submitted: true, result: studentResult(updated, publicationRow)});
    }
    return done({error: 'درخواست آزمون معتبر نیست.'}, 404);
  };
}
