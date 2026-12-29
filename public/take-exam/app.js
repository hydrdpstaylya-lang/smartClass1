const $ = id => document.getElementById(id);
const fa = value => Number(value).toLocaleString('fa-IR');
const state = {
  code: '',
  exam: null,
  questions: [],
  answers: {},
  attemptToken: '',
  deadlineAt: null,
  current: 0,
  submitting: false,
  timer: null,
  saveTimer: null,
  saving: false,
  saveQueued: false,
  submitted: false,
  integrityMonitoring: false,
  integritySending: false,
  integrityReport: null,
  pendingIntegrityEvents: [],
  lastIntegrityEventAt: {}
};
const storageKey = code => 'smartclass.online-exam.' + code;

function notice(message, error = false) {
  const box = $('notice');
  box.textContent = message;
  box.classList.toggle('error', error);
  box.hidden = !message;
}
async function api(path, options = {}) {
  const headers = {};
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.token) headers['X-Exam-Attempt'] = options.token;
  const response = await fetch(path, {
    method: options.method || 'GET',
    headers,
    credentials: 'same-origin',
    cache: 'no-store',
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    signal: AbortSignal.timeout(20000),
    keepalive: options.keepalive === true
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'ارتباط با سرور برقرار نشد.');
  return data;
}
function normalizedCode(value) {
  return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
}
function formatDate(value) {
  return value ? new Date(value).toLocaleString('fa-IR', {dateStyle: 'medium', timeStyle: 'short'}) : '';
}
function setButtons(disabled) {
  $('load-button').disabled = disabled;
  $('start-button').disabled = disabled;
  $('submit-button').disabled = disabled;
  $('previous-button').disabled = disabled;
  $('next-button').disabled = disabled;
}
async function lookupExam(code) {
  state.code = normalizedCode(code);
  if (state.code.length !== 8) throw new Error('کد آزمون باید دقیقاً ۸ نویسه باشد.');
  const result = await api('/api/exams/' + state.code);
  state.exam = result.exam;
  $('exam-title').textContent = state.exam.title;
  $('exam-meta').textContent = state.exam.subject + ' · پایهٔ ' + fa(state.exam.grade) + ' · ' +
    fa(state.exam.count) + ' سؤال · ' +
    (state.exam.durationMinutes ? fa(state.exam.durationMinutes) + ' دقیقه' : 'بدون محدودیت زمانی');
  const status = state.exam.state;
  const box = $('exam-state');
  box.className = 'state-line ' + status;
  box.textContent = status === 'open' ? 'آزمون آمادهٔ شروع است.' :
    status === 'scheduled' ? 'شروع آزمون: ' + formatDate(state.exam.startsAt) :
    'مهلت شرکت در این آزمون پایان یافته است.';
  $('candidate-form').hidden = status !== 'open';
  $('exam-summary').hidden = false;
  $('join-card').classList.add('loaded');
  notice(result.message || '');
}
$('exam-code').addEventListener('input', event => {
  event.target.value = normalizedCode(event.target.value);
});
$('lookup-form').addEventListener('submit', async event => {
  event.preventDefault();
  setButtons(true);
  notice('');
  try {
    await lookupExam($('exam-code').value);
    await restoreAttempt();
  } catch (error) {
    notice(error.message, true);
    $('exam-summary').hidden = true;
  } finally {
    setButtons(false);
  }
});
function loadLocalSession() {
  try {
    const raw = sessionStorage.getItem(storageKey(state.code));
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}
function saveLocalSession() {
  try {
    sessionStorage.setItem(storageKey(state.code), JSON.stringify({
      token: state.attemptToken,
      answers: state.answers,
      pendingIntegrityEvents: state.pendingIntegrityEvents
    }));
  } catch {}
}
function queueIntegrityEvent(type) {
  const now=Date.now(),last=state.lastIntegrityEventAt[type]||0;
  if(now-last<1500||!state.attemptToken||state.submitting||state.submitted)return;
  state.lastIntegrityEventAt[type]=now;
  const id=typeof crypto.randomUUID==='function'?crypto.randomUUID():'evt_'+Date.now().toString(36)+'_'+Math.random().toString(36).slice(2);
  state.pendingIntegrityEvents.push({id,type});
  state.pendingIntegrityEvents=state.pendingIntegrityEvents.slice(-20);
  saveLocalSession();
  void flushIntegrityEvents();
}
async function flushIntegrityEvents() {
  if(state.integritySending||!state.attemptToken||!navigator.onLine||state.submitting||state.submitted)return;
  state.integritySending=true;
  try {
    while(state.pendingIntegrityEvents.length&&navigator.onLine&&!state.submitting&&!state.submitted) {
      const event=state.pendingIntegrityEvents[0];
      try {
        const result=await api('/api/exams/'+state.code+'/event',{method:'POST',token:state.attemptToken,body:{type:event.type,eventId:event.id},keepalive:true});
        state.integrityReport=result.integrity||state.integrityReport;
        state.pendingIntegrityEvents.shift();
        saveLocalSession();
      } catch { break; }
    }
  } finally { state.integritySending=false; }
}
function startIntegrityMonitoring() {
  if(state.integrityMonitoring)return;
  state.integrityMonitoring=true;
  document.addEventListener('visibilitychange',()=>{if(document.hidden)queueIntegrityEvent('tab_hidden');});
  window.addEventListener('offline',()=>queueIntegrityEvent('connection_lost'));
  window.addEventListener('online',()=>{queueIntegrityEvent('connection_restored');void flushIntegrityEvents();});
  void flushIntegrityEvents();
}
async function restoreAttempt() {
  const saved = loadLocalSession();
  state.pendingIntegrityEvents = Array.isArray(saved?.pendingIntegrityEvents) ? saved.pendingIntegrityEvents.filter(event => event && ['tab_hidden','connection_lost','connection_restored'].includes(event.type) && typeof event.id === 'string').slice(0,20) : [];
  if (!saved || !saved.token) return;
  try {
    const result = await api('/api/exams/' + state.code + '/attempt', {token: saved.token});
    state.attemptToken = saved.token;
    state.exam = result.exam;
    state.questions = result.exam.questions || [];
    state.deadlineAt = result.deadlineAt || null;
    state.integrityReport = result.integrity || null;
    const serverAnswers = result.answers && typeof result.answers === 'object' ? result.answers : {};
    const localAnswers = saved.answers && typeof saved.answers === 'object' ? saved.answers : {};
    state.answers = {...serverAnswers, ...localAnswers};
    const localIsNewer = JSON.stringify(serverAnswers) !== JSON.stringify(state.answers);
    if (result.submitted) {
      state.submitted = true;
      showResult(result.result, result.exam.showResults);
      return;
    }
    startClock();
    showExam();
    startIntegrityMonitoring();
    if (localIsNewer) scheduleServerSave();
  } catch {
    sessionStorage.removeItem(storageKey(state.code));
  }
}
$('candidate-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (!state.exam || state.exam.state !== 'open') return;
  const studentName = $('student-name').value.trim();
  const className = $('class-name').value.trim();
  if (studentName.length < 2) {
    notice('نام خود را کامل وارد کن.', true);
    return;
  }
  $('start-button').disabled = true;
  notice('');
  try {
    const result = await api('/api/exams/' + state.code + '/start', {
      method: 'POST',
      body: {studentName, className}
    });
    state.attemptToken = result.attemptToken;
    state.submitted = false;
    state.pendingIntegrityEvents = [];
    state.lastIntegrityEventAt = {};
    state.integrityReport = null;
    state.exam = result.exam;
    state.questions = result.exam.questions || [];
    state.deadlineAt = result.deadlineAt || null;
    state.answers = {};
    state.current = 0;
    saveLocalSession();
    startClock();
    showExam();
    startIntegrityMonitoring();
  } catch (error) {
    notice(error.message, true);
  } finally {
    $('start-button').disabled = false;
  }
});
function isAnswered(question) {
  const value = state.answers[String(question.id)];
  if (question.type === 'choice') return !!value && Number.isInteger(value.choiceId);
  if (question.type === 'boolean') return typeof value === 'boolean';
  return typeof value === 'string' && value.trim().length > 0;
}
function updateProgress() {
  const done = state.questions.filter(isAnswered).length;
  $('answered-count').textContent = fa(done) + ' از ' + fa(state.questions.length) + ' سؤال پاسخ داده شده';
  $('progress-bar').style.width = (state.questions.length ? done / state.questions.length * 100 : 0) + '%';
  $('question-nav').querySelectorAll('button').forEach((button, index) => {
    const q = state.questions[index];
    button.classList.toggle('answered', isAnswered(q));
    button.classList.toggle('current', index === state.current);
    button.setAttribute('aria-current', index === state.current ? 'step' : 'false');
  });
}
function makeOption(question, option, index) {
  const label = document.createElement('label');
  label.className = 'answer-option';
  const radio = document.createElement('input');
  radio.type = 'radio';
  radio.name = 'question-' + question.id;
  radio.value = String(option.id);
  radio.checked = state.answers[String(question.id)] && state.answers[String(question.id)].choiceId === option.id;
  const letter = document.createElement('span');
  letter.className = 'option-letter';
  letter.textContent = ['الف', 'ب', 'پ', 'ت'][index] || fa(index + 1);
  const text = document.createElement('span');
  text.className = 'option-text';
  text.textContent = option.label;
  label.append(radio, letter, text);
  radio.addEventListener('change', () => {
    state.answers[String(question.id)] = {type: 'choice', choiceId: option.id};
    saveLocalSession();
    updateProgress();
    scheduleServerSave();
  });
  return label;
}
function makeBooleanOption(question, value, labelText) {
  const label = document.createElement('label');
  label.className = 'answer-option';
  const radio = document.createElement('input');
  radio.type = 'radio';
  radio.name = 'question-' + question.id;
  radio.value = String(value);
  radio.checked = state.answers[String(question.id)] === value;
  const text = document.createElement('span');
  text.className = 'option-text';
  text.textContent = labelText;
  label.append(radio, text);
  radio.addEventListener('change', () => {
    state.answers[String(question.id)] = value;
    saveLocalSession();
    updateProgress();
    scheduleServerSave();
  });
  return label;
}
function renderQuestion() {
  const q = state.questions[state.current];
  if (!q) return;
  const labels = {choice:'چهارگزینه‌ای',short:'تشریحی',boolean:'درست یا نادرست',fill:'جای خالی'};
  $('question-counter').textContent = 'سؤال ' + fa(state.current + 1) + ' از ' + fa(state.questions.length);
  $('question-kind').textContent = (labels[q.type] || 'سؤال') + ' · ' + fa(q.points ?? 1) + ' نمره';
  $('question-prompt').textContent = q.prompt;
  const cognitiveLabels = {remember:'یادآوری',understand:'درک و فهم',apply:'کاربرد',analyze:'تحلیل',evaluate:'ارزشیابی',create:'تفکر خلاق'};
  const skillText = [q.skill || '',cognitiveLabels[q.cognitiveLevel] || ''].filter(Boolean).join(' · ');
  $('question-skill').textContent = skillText;
  $('question-skill').hidden = !skillText;
  const area = $('answer-area');
  area.replaceChildren();
  if (q.type === 'choice') {
    (q.options || []).forEach((option, index) => area.append(makeOption(q, option, index)));
  } else if (q.type === 'boolean') {
    area.append(makeBooleanOption(q, true, 'درست'));
    area.append(makeBooleanOption(q, false, 'نادرست'));
  } else {
    const label = document.createElement('label');
    label.className = 'field short-answer-field';
    label.textContent = q.type === 'fill' ? 'پاسخ جای خالی:' : 'پاسخ تشریحی خود را بنویس:';
    const input = document.createElement(q.type === 'fill' ? 'input' : 'textarea');
    if (q.type === 'fill') {
      input.type = 'text';
      input.maxLength = 1000;
      input.placeholder = 'کلمه یا عبارت درست را بنویس…';
    } else {
      input.rows = 5;
      input.maxLength = 2000;
      input.placeholder = 'پاسخ تشریحی خود را اینجا بنویس…';
    }
    input.value = state.answers[String(q.id)] || '';
    input.addEventListener('input', () => {
      state.answers[String(q.id)] = input.value.slice(0, q.type === 'fill' ? 1000 : 2000);
      saveLocalSession();
      updateProgress();
      scheduleServerSave();
    });
    label.append(input);
    area.append(label);
  }
  $('previous-button').disabled = state.current === 0;
  $('next-button').disabled = state.current === state.questions.length - 1;
  updateProgress();
}
function renderQuestionNav() {
  const nav = $('question-nav');
  nav.replaceChildren();
  state.questions.forEach((question, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = fa(index + 1);
    button.setAttribute('aria-label', 'رفتن به سؤال ' + fa(index + 1));
    button.addEventListener('click', () => {
      state.current = index;
      renderQuestion();
    });
    nav.append(button);
  });
}
function setSaveStatus(message, failed = false) {
  const node = $('save-status');
  if (!node) return;
  node.textContent = message;
  node.classList.toggle('failed', failed);
}
function scheduleServerSave() {
  if (!state.attemptToken || state.submitting) return;
  clearTimeout(state.saveTimer);
  setSaveStatus('در حال ذخیرهٔ پاسخ‌ها…');
  state.saveTimer = setTimeout(() => void saveAnswersToServer(), 900);
}
async function saveAnswersToServer() {
  if (!state.attemptToken || state.submitting) return;
  if (state.saving) {
    state.saveQueued = true;
    return;
  }
  state.saving = true;
  try {
    await api('/api/exams/' + state.code + '/attempt', {
      method: 'PUT', token: state.attemptToken, body: {answers: state.answers}
    });
    setSaveStatus('پاسخ‌ها روی سرور ذخیره شد.');
  } catch {
    setSaveStatus('ذخیرهٔ سرور انجام نشد؛ اتصال اینترنت را بررسی کن.', true);
  } finally {
    state.saving = false;
    if (state.saveQueued && !state.submitting) {
      state.saveQueued = false;
      scheduleServerSave();
    }
  }
}
function showExam() {
  $('join-card').hidden = true;
  $('exam-panel').hidden = false;
  $('result-panel').hidden = true;
  $('active-title').textContent = state.exam.title;
  $('active-meta').textContent = state.exam.subject + ' · پایهٔ ' + fa(state.exam.grade) + ' · ' + fa(state.questions.length) + ' سؤال · ' + fa(state.questions.reduce((sum,q)=>sum+Number(q.points??1),0)) + ' نمره';
  renderQuestionNav();
  renderQuestion();
}
$('previous-button').addEventListener('click', () => {
  if (state.current > 0) {
    state.current--;
    renderQuestion();
  }
});
$('next-button').addEventListener('click', () => {
  if (state.current < state.questions.length - 1) {
    state.current++;
    renderQuestion();
  }
});
$('submit-button').addEventListener('click', () => void submitExam(false));
async function submitExam(expired) {
  if (state.submitting || !state.attemptToken) return;
  if (!expired && !window.confirm('پاسخ‌ها ثبت نهایی شوند؟ پس از ثبت، امکان ویرایش وجود ندارد.')) return;
  clearTimeout(state.saveTimer);
  while (state.saving) await new Promise(resolve => setTimeout(resolve, 30));
  await flushIntegrityEvents();
  await saveAnswersToServer();
  clearTimeout(state.saveTimer);
  state.saveQueued = false;
  state.submitting = true;
  $('submit-button').disabled = true;
  try {
    const result = await api('/api/exams/' + state.code + '/submit', {
      method: 'POST',
      token: state.attemptToken,
      body: {answers: state.answers}
    });
    state.submitted = true;
    sessionStorage.removeItem(storageKey(state.code));
    clearInterval(state.timer);
    showResult(result.result, state.exam.showResults);
  } catch (error) {
    notice((expired ? 'زمان آزمون تمام شده است. ' : '') + error.message, true);
    $('submit-button').disabled = false;
  } finally {
    state.submitting = false;
  }
}
function startClock() {
  clearInterval(state.timer);
  const update = () => {
    if (!state.deadlineAt) {
      $('timer').textContent = 'بدون محدودیت';
      $('timer').classList.remove('urgent');
      return;
    }
    const remaining = Math.max(0, state.deadlineAt - Date.now());
    const seconds = Math.ceil(remaining / 1000);
    const minutes = Math.floor(seconds / 60);
    const rest = seconds % 60;
    $('timer').textContent = fa(minutes).padStart(2, '۰') + ':' + fa(rest).padStart(2, '۰');
    $('timer').classList.toggle('urgent', seconds <= 60);
    if (remaining <= 0) {
      clearInterval(state.timer);
      void submitExam(true);
    }
  };
  update();
  state.timer = setInterval(update, 1000);
}
function showResult(result, showResults) {
  clearInterval(state.timer);
  $('exam-panel').hidden = true;
  $('join-card').hidden = true;
  $('result-panel').hidden = false;
  $('result-title').textContent = 'پاسخ‌ها با موفقیت ثبت شد.';
  const score = $('result-score');
  score.hidden = true;
  score.textContent = '';
  if (!showResults) {
    $('result-message').textContent = 'پاسخ‌ها برای آموزگار ارسال شد. نتیجه پس از بررسی در اختیار تو قرار می‌گیرد.';
  } else if (!result) {
    $('result-message').textContent = 'پاسخ‌ها ثبت شد. نتیجه در حال آماده‌سازی است.';
  } else if (result.needsReview) {
    $('result-message').textContent = 'سؤال‌های چهارگزینه‌ای، درست/نادرست و جای خالی خودکار تصحیح شدند؛ پاسخ‌های تشریحی برای بررسی به آموزگار ارسال شده‌اند.';
    score.hidden = false;
    score.textContent = 'نمرهٔ خودکار: ' + fa(result.autoScore) + ' از ' + fa(result.maxScore);
  } else {
    $('result-message').textContent = 'نتیجهٔ نهایی آزمون آماده است.';
    score.hidden = false;
    score.textContent = fa(result.percent) + '٪';
  }
}
const initialCode = normalizedCode(new URLSearchParams(location.search).get('code'));
if (initialCode) {
  $('exam-code').value = initialCode;
  lookupExam(initialCode).then(restoreAttempt).catch(error => notice(error.message, true));
}
