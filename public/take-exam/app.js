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
  finalizing: false,
  timer: null,
  saveTimer: null,
  saving: false,
  saveQueued: false,
  integrityLastSent: {},
  pendingIntegrityEvents: [],
  integritySending: false,
  heartbeatTimer: null,
  recorder: null,
  recordingStream: null,
  recordingChunks: [],
  recordingMimeType: '',
  recordingScope: 'screen_only',
  recordingStartedAt: 0,
  recordingUploadPromise: null,
  recordingBytes: 0,
  recordingId: '',
  recordingUploadUrl: '',
  recordingUploadToken: '',
  recordingUploadPath: '',
  recordingExisting: null,
  recordingMaxBytes: 40 * 1024 * 1024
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
  if (!response.ok) {
    const error = new Error(data.error || 'ارتباط با سرور برقرار نشد.');
    error.status = response.status;
    throw error;
  }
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
  $('integrity-disclosure').hidden = !state.exam.integrityMonitoring;
  $('screen-recording-disclosure').hidden = !state.exam.screenRecordingEnabled;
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
function sendExamHeartbeat() {
  if (!state.attemptToken || state.submitting || state.finalizing || !navigator.onLine || document.visibilityState !== 'visible') return;
  void api('/api/exams/' + state.code + '/heartbeat', {
    method: 'POST', token: state.attemptToken, body: {}, keepalive: true
  }).catch(() => {});
}
function startExamHeartbeat() {
  stopExamHeartbeat();
  sendExamHeartbeat();
  state.heartbeatTimer = setInterval(sendExamHeartbeat, 25000);
}
function stopExamHeartbeat() {
  if (state.heartbeatTimer) clearInterval(state.heartbeatTimer);
  state.heartbeatTimer = null;
}
async function flushIntegrityEvents() {
  if (state.integritySending || !state.attemptToken || !state.exam?.integrityMonitoring || !navigator.onLine || state.submitting) return;
  state.integritySending = true;
  try {
    while (state.pendingIntegrityEvents.length && navigator.onLine && !state.submitting) {
      const event = state.pendingIntegrityEvents[0];
      try {
        await api('/api/exams/' + state.code + '/integrity', {
          method: 'POST', token: state.attemptToken, body: {type: event.type}, keepalive: true
        });
        state.pendingIntegrityEvents.shift();
        saveLocalSession();
      } catch {
        break;
      }
    }
  } finally {
    state.integritySending = false;
  }
}
function recordIntegrityEvent(type) {
  if (!state.attemptToken || !state.exam?.integrityMonitoring || state.submitting) return;
  const allowed = new Set(['tab_hidden','window_blur','connection_lost','connection_restored']);
  if (!allowed.has(type)) return;
  const now = Date.now();
  if (now - Number(state.integrityLastSent[type] || 0) < 4000) return;
  state.integrityLastSent[type] = now;
  state.pendingIntegrityEvents.push({type, at: now});
  state.pendingIntegrityEvents = state.pendingIntegrityEvents.slice(-20);
  saveLocalSession();
  void flushIntegrityEvents();
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') recordIntegrityEvent('tab_hidden');
});
window.addEventListener('blur', () => {
  if (document.visibilityState !== 'hidden') recordIntegrityEvent('window_blur');
});
window.addEventListener('offline', () => recordIntegrityEvent('connection_lost'));
window.addEventListener('online', () => {
  recordIntegrityEvent('connection_restored');
  void flushIntegrityEvents();
  if (state.attemptToken && !state.submitting && !state.finalizing) {
    scheduleServerSave();
    sendExamHeartbeat();
  }
});
function chooseRecordingMimeType() {
  if (!window.MediaRecorder) return '';
  const options = ['video/webm','video/mp4'];
  return options.find(type => MediaRecorder.isTypeSupported(type)) || '';
}
function setRecordingStatus(message, failed = false) {
  const box = $('recording-status');
  if (!box) return;
  box.textContent = message;
  box.classList.toggle('failed', failed);
}
function encodeMetadataValue(value) {
  const bytes = new TextEncoder().encode(String(value));
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
async function getTusOffset(uploadUrl) {
  const response = await fetch(uploadUrl, {
    method: 'HEAD',
    headers: {'Tus-Resumable': '1.0.0'},
    cache: 'no-store'
  });
  if (!response.ok) throw new Error('وضعیت بارگذاری قابل بازیابی نیست (HTTP ' + response.status + ').');
  const offset = Number(response.headers.get('Upload-Offset'));
  if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('پاسخ فضای ذخیره‌سازی برای ادامهٔ بارگذاری معتبر نیست.');
  return offset;
}
async function uploadRecordingResumable(blob, mimeType) {
  if (!state.recordingUploadUrl || !state.recordingUploadToken || !state.recordingUploadPath) {
    throw new Error('نشانی یا مجوز امن بارگذاری کامل نیست؛ ضبط ذخیره نشد.');
  }
  const metadata = [
    'bucketName ' + encodeMetadataValue('exam-recordings'),
    'objectName ' + encodeMetadataValue(state.recordingUploadPath),
    'contentType ' + encodeMetadataValue(mimeType)
  ].join(',');
  const created = await fetch(state.recordingUploadUrl, {
    method: 'POST',
    headers: {
      'Tus-Resumable': '1.0.0',
      'Upload-Length': String(blob.size),
      'Upload-Metadata': metadata,
      'x-signature': state.recordingUploadToken
    },
    cache: 'no-store'
  });
  if (!created.ok) {
    const detail = (await created.text().catch(() => '')).slice(0, 140);
    throw new Error('شروع بارگذاری امن ناموفق بود (HTTP ' + created.status + '). ' + detail);
  }
  const location = created.headers.get('Location');
  if (!location) throw new Error('نشانی ادامهٔ بارگذاری از فضای ذخیره‌سازی دریافت نشد.');
  const uploadUrl = new URL(location, state.recordingUploadUrl).toString();
  const chunkSize = 6 * 1024 * 1024;
  let offset = 0;
  let failures = 0;
  while (offset < blob.size) {
    const end = Math.min(offset + chunkSize, blob.size);
    try {
      const response = await fetch(uploadUrl, {
        method: 'PATCH',
        headers: {
          'Tus-Resumable': '1.0.0',
          'Upload-Offset': String(offset),
          'Content-Type': 'application/offset+octet-stream'
        },
        body: blob.slice(offset, end),
        cache: 'no-store'
      });
      if (response.status === 409) {
        const recoveredOffset = await getTusOffset(uploadUrl);
        if (recoveredOffset < offset || recoveredOffset > blob.size) {
          throw new Error('موقعیت ادامهٔ بارگذاری معتبر نیست.');
        }
        offset = recoveredOffset;
        continue;
      }
      if (!response.ok) {
        const error = new Error('ارسال بخش ویدئو ناموفق بود (HTTP ' + response.status + ').');
        error.retryable = response.status === 408 || response.status === 429 || response.status >= 500;
        throw error;
      }
      const nextOffset = Number(response.headers.get('Upload-Offset'));
      if (!Number.isSafeInteger(nextOffset) || nextOffset <= offset || nextOffset > blob.size) {
        throw new Error('تأیید دریافت بخش ویدئو از سرور معتبر نبود.');
      }
      offset = nextOffset;
      failures = 0;
      setRecordingStatus('بارگذاری امن ویدئو: ' + fa(Math.floor(offset / blob.size * 100)) + '٪');
    } catch (error) {
      if (error?.retryable === false) throw error;
      failures++;
      if (failures > 4) throw new Error('اتصال برای بارگذاری ویدئو پایدار نماند؛ پاسخ‌های آزمون جداگانه ذخیره می‌شوند.');
      setRecordingStatus('اتصال ناپایدار شد؛ در حال ادامه از آخرین بخش دریافت‌شده…', true);
      await new Promise(resolve => setTimeout(resolve, [1000, 2500, 5000, 8000][failures - 1]));
      offset = await getTusOffset(uploadUrl);
      if (offset > blob.size) throw new Error('موقعیت بارگذاری از اندازهٔ ویدئو بیشتر است.');
    }
  }
}
function updateRecordingControls() {
  const panel = $('recording-panel');
  if (!panel) return;
  const enabled = !!state.exam?.screenRecordingEnabled && !!state.attemptToken && !state.submitting && !state.finalizing;
  panel.hidden = !enabled;
  if (!enabled) return;
  const button = $('recording-start-button');
  const supported = !!(navigator.mediaDevices?.getDisplayMedia && chooseRecordingMimeType());
  if (state.recordingExisting === 'ready') {
    button.hidden = true;
    setRecordingStatus('ویدئوی این تلاش قبلاً در آرشیو خصوصی ثبت شده است.');
    return;
  }
  if (state.recordingExisting === 'uploading') {
    button.disabled = true;
    setRecordingStatus('برای این تلاش یک بارگذاری قبلی ثبت شده است؛ وضعیت آن باید توسط آموزگار بررسی شود.', true);
    return;
  }
  if (!supported && !state.recorder) {
    button.disabled = true;
    setRecordingStatus('این مرورگر ضبط صفحه را پشتیبانی نمی‌کند. هیچ ضبطی انجام نمی‌شود؛ آزمون بدون ضبط ادامه دارد.');
  } else if (state.recorder && state.recorder.state === 'recording') {
    button.hidden = true;
    $('recording-active-indicator').hidden = false;
    setRecordingStatus(state.recordingScope === 'screen_and_system_audio'
      ? 'تصویر صفحه و صدای سیستم در حال ثبت است. می‌توانی اشتراک‌گذاری را از خود دستگاه متوقف کنی.'
      : 'تصویر صفحه در حال ثبت است؛ صدای سیستم در این دستگاه در دسترس نبود.');
  }
}
async function requestScreenRecording() {
  if (!state.exam?.screenRecordingEnabled || !state.attemptToken || state.submitting || state.finalizing) return;
  const mimeType = chooseRecordingMimeType();
  if (!navigator.mediaDevices?.getDisplayMedia || !mimeType) {
    setRecordingStatus('این مرورگر امکان ضبط صفحه را ندارد؛ آزمون بدون ضبط ادامه می‌یابد.', true);
    return;
  }
  $('recording-start-button').disabled = true;
  setRecordingStatus('پنجرهٔ رسمی اشتراک‌گذاری صفحه را تأیید کن. ضبط هنوز آغاز نشده است.');
  try {
    // This call is intentionally made directly from the student's button click.
    // The browser/OS owns the share picker and the student chooses what to share.
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: {frameRate: {ideal: 12, max: 15}},
      audio: true
    });
    const videoTrack = stream.getVideoTracks()[0];
    if (!videoTrack) throw new Error('سیستم‌عامل اجازهٔ اشتراک‌گذاری تصویر صفحه را نداد.');
    state.recordingStream = stream;
    state.recordingMimeType = mimeType;
    state.recordingScope = stream.getAudioTracks().length ? 'screen_and_system_audio' : 'screen_only';
    setRecordingStatus('مجوز دستگاه دریافت شد؛ در حال ثبت اجازه و آماده‌سازی فضای خصوصی…');
    const init = await api('/api/exams/' + state.code + '/recording-init', {
      method: 'POST',
      token: state.attemptToken,
      body: {consent: true, mimeType, scope: state.recordingScope}
    });
    state.recordingId = init.recordingId;
    state.recordingUploadUrl = init.uploadUrl;
    state.recordingUploadToken = init.uploadToken;
    state.recordingUploadPath = init.uploadPath;
    state.recordingExisting = 'uploading';
    state.recordingMaxBytes = Math.min(40 * 1024 * 1024, Number(init.maxBytes) || 40 * 1024 * 1024);
    state.recordingChunks = [];
    state.recordingBytes = 0;
    state.recordingStartedAt = Date.now();
    const recorder = new MediaRecorder(stream, {
      mimeType,
      videoBitsPerSecond: 320000,
      audioBitsPerSecond: 48000
    });
    state.recorder = recorder;
    state.recordingUploadPromise = new Promise(resolve => {
      recorder.addEventListener('stop', () => {
        void uploadFinishedRecording().finally(resolve);
      }, {once: true});
    });
    recorder.addEventListener('dataavailable', event => {
      if (!event.data || !event.data.size) return;
      state.recordingBytes += event.data.size;
      if (state.recordingBytes > state.recordingMaxBytes) {
        setRecordingStatus('حجم ضبط به سقف ' + fa(Math.round(state.recordingMaxBytes / 1024 / 1024)) + ' مگابایت رسید؛ ضبط متوقف می‌شود و فایل فعلی بارگذاری خواهد شد.', true);
        if (recorder.state === 'recording') recorder.stop();
        return;
      }
      state.recordingChunks.push(event.data);
    });
    videoTrack.addEventListener('ended', () => {
      void stopScreenRecording();
    }, {once: true});
    recorder.start(4000);
    $('recording-start-button').hidden = true;
    $('recording-active-indicator').hidden = false;
    setRecordingStatus(state.recordingScope === 'screen_and_system_audio'
      ? 'تصویر صفحه و صدای سیستم در حال ضبط است. دوربین و میکروفون ضبط نمی‌شوند.'
      : 'تصویر صفحه در حال ضبط است؛ این دستگاه صدای سیستم را ارائه نکرد.');
  } catch (error) {
    if (state.recordingStream) state.recordingStream.getTracks().forEach(track => track.stop());
    state.recordingStream = null;
    state.recorder = null;
    if (state.recordingId) {
      void api('/api/exams/' + state.code + '/recording-failed', {method:'POST',token:state.attemptToken,body:{recordingId:state.recordingId}}).catch(() => {});
      state.recordingId = '';
      state.recordingUploadUrl = '';
      state.recordingUploadToken = '';
      state.recordingUploadPath = '';
      state.recordingExisting = 'failed';
    }
    $('recording-start-button').disabled = false;
    const message = error && error.name === 'NotAllowedError'
      ? 'مجوز ضبط پذیرفته نشد یا اشتراک‌گذاری لغو شد؛ آزمون بدون ضبط ادامه پیدا می‌کند.'
      : (error?.message || 'ضبط صفحه در این دستگاه شروع نشد؛ آزمون بدون ضبط ادامه می‌یابد.');
    setRecordingStatus(message, true);
  }
}
async function uploadFinishedRecording() {
  const recorder = state.recorder;
  const mimeType = state.recordingMimeType || recorder?.mimeType || 'video/webm';
  const blob = new Blob(state.recordingChunks, {type: mimeType});
  const durationSeconds = Math.max(1, Math.round((Date.now() - state.recordingStartedAt) / 1000));
  try {
    if (blob.size < 1024) throw new Error('فایل ضبط‌شده برای ذخیره‌سازی معتبر نیست.');
    if (blob.size > state.recordingMaxBytes) throw new Error('حجم ویدئو از سقف مجاز ' + fa(Math.round(state.recordingMaxBytes / 1024 / 1024)) + ' مگابایت بیشتر است.');
    setRecordingStatus('ضبط پایان یافت؛ فایل در فضای خصوصی بارگذاری می‌شود…');
    if (!state.recordingId || !state.recordingUploadUrl) throw new Error('مجوز یا نشانی امن بارگذاری ثبت نشده است.');
    await uploadRecordingResumable(blob, mimeType);
    await api('/api/exams/' + state.code + '/recording-complete', {
      method: 'POST',
      token: state.attemptToken,
      body: {recordingId: state.recordingId, sizeBytes: blob.size, durationSeconds}
    });
    state.recordingExisting = 'ready';
    state.recordingUploadUrl = '';
    state.recordingUploadToken = '';
    state.recordingUploadPath = '';
    setRecordingStatus('ویدئو با موفقیت در آرشیو خصوصی مدرسه ثبت شد؛ فقط آموزگار مجاز و مدیر می‌توانند آن را ببینند.');
  } catch (error) {
    if (state.recordingId) {
      state.recordingExisting = 'failed';
      void api('/api/exams/' + state.code + '/recording-failed', {
        method: 'POST', token: state.attemptToken, body: {recordingId: state.recordingId}
      }).catch(() => {});
    }
    setRecordingStatus((error?.message || 'بارگذاری ویدئو انجام نشد.') + ' پاسخ‌های آزمون همچنان جداگانه ثبت می‌شوند.', true);
  } finally {
    if (state.recordingStream) state.recordingStream.getTracks().forEach(track => track.stop());
    state.recordingStream = null;
    state.recorder = null;
    state.recordingUploadUrl = '';
    state.recordingUploadToken = '';
    state.recordingUploadPath = '';
    state.recordingChunks = [];
    state.recordingBytes = 0;
    $('recording-active-indicator').hidden = true;
    $('recording-start-button').hidden = false;
    $('recording-start-button').disabled = false;
    updateRecordingControls();
  }
}
async function stopScreenRecording() {
  const recorder = state.recorder;
  if (!recorder) return state.recordingUploadPromise || Promise.resolve();
  const pending = state.recordingUploadPromise;
  if (recorder.state !== 'inactive') recorder.stop();
  if (pending) await pending;
}
$('recording-start-button').addEventListener('click', () => void requestScreenRecording());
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
async function restoreAttempt() {
  const saved = loadLocalSession();
  if (!saved || !saved.token) return;
  try {
    const result = await api('/api/exams/' + state.code + '/attempt', {token: saved.token});
    state.attemptToken = saved.token;
    state.pendingIntegrityEvents = Array.isArray(saved.pendingIntegrityEvents)
      ? saved.pendingIntegrityEvents.filter(event => event && ['tab_hidden','window_blur','connection_lost','connection_restored'].includes(event.type)).slice(-20)
      : [];
    state.exam = result.exam;
    state.recordingExisting = result.recordingStatus || null;
    state.questions = result.exam.questions || [];
    state.deadlineAt = result.deadlineAt || null;
    const serverAnswers = result.answers && typeof result.answers === 'object' ? result.answers : {};
    const localAnswers = saved.answers && typeof saved.answers === 'object' ? saved.answers : {};
    state.answers = {...serverAnswers, ...localAnswers};
    const localIsNewer = JSON.stringify(serverAnswers) !== JSON.stringify(state.answers);
    if (result.submitted) {
      showResult(result.result, result.exam.showResults);
      return;
    }
    startClock();
    showExam();
    void flushIntegrityEvents();
    if (localIsNewer) scheduleServerSave();
  } catch (error) {
    // Keep the local attempt and answers after network/server failures. Only an
    // explicit invalid-session response makes the saved attempt unusable.
    if (Number(error?.status) === 401) {
      sessionStorage.removeItem(storageKey(state.code));
      notice('جلسهٔ قبلی آزمون معتبر نیست؛ برای شروع دوباره با آموزگار هماهنگ کن.', true);
    } else {
      notice('اتصال برای بازیابی آزمون برقرار نشد. پاسخ‌های ذخیره‌شده روی این دستگاه حفظ شدند؛ اینترنت را وصل کن و دوباره کد آزمون را بررسی کن.', true);
    }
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
    state.pendingIntegrityEvents = [];
    state.integrityLastSent = {};
    state.exam = result.exam;
    state.questions = result.exam.questions || [];
    state.deadlineAt = result.deadlineAt || null;
    state.answers = {};
    state.current = 0;
    saveLocalSession();
    startClock();
    showExam();
    updateRecordingControls();
    if (state.exam?.screenRecordingEnabled && !state.recorder) setRecordingStatus('برای شروع ضبط، روی «اجازه می‌دهم» بزن؛ می‌توانی بدون ضبط هم آزمون بدهی.');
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
  startExamHeartbeat();
  $('exam-panel').hidden = false;
  $('result-panel').hidden = true;
  $('active-title').textContent = state.exam.title;
  $('active-meta').textContent = state.exam.subject + ' · پایهٔ ' + fa(state.exam.grade) + ' · ' + fa(state.questions.length) + ' سؤال · ' + fa(state.questions.reduce((sum,q)=>sum+Number(q.points??1),0)) + ' نمره';
  renderQuestionNav();
  renderQuestion();
  updateRecordingControls();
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
  if (state.submitting || state.finalizing || !state.attemptToken) return;
  if (!expired && !window.confirm('پاسخ‌ها ثبت نهایی شوند؟ پس از ثبت، امکان ویرایش وجود ندارد.')) return;
  // Prevent duplicate submissions while pending autosaves and optional
  // recording uploads are being finalized.
  state.finalizing = true;
  $('submit-button').disabled = true;
  clearTimeout(state.saveTimer);
  while (state.saving) await new Promise(resolve => setTimeout(resolve, 30));
  await saveAnswersToServer();
  await stopScreenRecording();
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
    sessionStorage.removeItem(storageKey(state.code));
    clearInterval(state.timer);
    showResult(result.result, state.exam.showResults);
  } catch (error) {
    notice((expired ? 'زمان آزمون تمام شده است. ' : '') + error.message, true);
    $('submit-button').disabled = false;
  } finally {
    state.submitting = false;
    state.finalizing = false;
    updateRecordingControls();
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
  $('recording-panel').hidden = true;
  stopExamHeartbeat();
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
