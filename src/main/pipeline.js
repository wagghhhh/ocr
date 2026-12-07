'use strict';

/**
 * OCR + translation pipeline. Every job is broadcast to the main window so
 * the home page can show progress and the final result.
 */

const fs = require('node:fs');
const path = require('node:path');
const { recognize } = require('./ocr');
const { translate } = require('./translate');
const { newId } = require('./util');

const MAX_UPLOAD_DIM = 2000;

class Pipeline {
  constructor(options) {
    this.worker = options.worker;
    this.configStore = options.configStore;
    this.history = options.history;
    this.tempDir = options.tempDir;
    this.emit = options.emit;
    this.onHistoryChanged = options.onHistoryChanged || null;
  }

  /** PNG (base64) for API upload, shrunk so that uploads stay reasonable. */
  async _prepareImage(imagePath) {
    const out = path.join(this.tempDir, 'upload-' + newId() + '.png');
    try {
      await this.worker.resize(imagePath, MAX_UPLOAD_DIM, out);
      return fs.readFileSync(out).toString('base64');
    } finally {
      fs.rm(out, { force: true }, () => {});
    }
  }

  _newJob(input) {
    const config = this.configStore.get();
    return {
      id: input.id || newId(),
      createdAt: input.createdAt || Date.now(),
      status: 'ocr',
      imagePath: input.imagePath,
      rect: input.rect || null,
      targetLang: config.translate.targetLang,
      ocrText: '',
      translatedText: '',
      engine: config.translate.engine,
      inputMode: null,
      note: null,
      error: null,
      timings: {},
    };
  }

  async _execute(job) {
    const config = this.configStore.get();
    job.targetLang = config.translate.targetLang;
    job.engine = config.translate.engine;
    job.status = 'ocr';
    this.emit('job', job);

    try {
      const ocr = await recognize(this.worker, job.imagePath, config.ocr);
      job.ocrText = ocr.text;
      job.ocrLanguage = ocr.language;
      job.ocrNote = ocr.note;
      job.timings.ocr = ocr.ms;
    } catch (err) {
      job.ocrText = '';
      job.ocrError = err.message;
    }
    job.status = 'translate';
    this.emit('job', job);

    try {
      const result = await translate({
        text: job.ocrText,
        imagePath: job.imagePath,
        config,
        prepareImage: (file) => this._prepareImage(file),
      });
      job.status = 'done';
      job.translatedText = result.text;
      job.engine = result.engine;
      job.inputMode = result.mode;
      job.note = result.note;
      job.timings.translate = result.ms;
    } catch (err) {
      job.status = 'error';
      job.error = err.message;
    }
    job.timings.total = Date.now() - job.createdAt;
    return job;
  }

  /** Capture -> OCR -> translate for a freshly saved screenshot. */
  async run(input) {
    const job = await this._execute(this._newJob(input));
    this.history.add(job);
    if (this.onHistoryChanged) this.onHistoryChanged();
    this.emit('job', job);
    return job;
  }

  /** A capture that was only saved (no OCR, no translation). */
  saved(input) {
    const job = this._newJob(input);
    job.status = 'saved';
    job.engine = null;
    this.emit('job', job);
    return job;
  }

  /** Run OCR + translation again for a history entry. */
  async retry(id) {
    const entry = this.history.get(id);
    if (!entry) throw new Error('找不到这条记录');
    if (!entry.imagePath || !fs.existsSync(entry.imagePath)) throw new Error('原图已不存在：' + (entry.imagePath || ''));
    const job = await this._execute(this._newJob({ id: entry.id, createdAt: entry.createdAt, imagePath: entry.imagePath, rect: entry.rect }));
    this.history.update(entry.id, job);
    if (this.onHistoryChanged) this.onHistoryChanged();
    this.emit('job', job);
    return job;
  }
}

module.exports = { Pipeline };
