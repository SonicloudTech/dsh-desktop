// bindings/asr-tools.js —— AsrTools 的 koffi FFI 绑定
// 库路径优先级: 构造参数 > 环境变量 ATR_LIB_PATH > <electron>/lib/<平台库名>
//
// 本文件注释即完整接口参考（可不分发 asr_tools.h）。
//
// 【产品形态】单一动态库，TLS/加密/JSON/WebSocket 依赖已全部静态编入库内，
//   运行期无额外第三方依赖。引擎：讯飞 IAT（国内/国际）/ Dotcws / Deepgram。
//
// 【典型调用序列】（一次语音识别会话；voice-agent.js 是完整范例）
//   const asr = new AsrTools('{"log_level":1}');        // 1. 创建句柄
//   asr.setEngineConfig(enginesJson);                    // 2. 注入引擎配置（凭据）
//   asr.start('{"func":"input","lang":"zh_cn"}');        // 3. 按下语音键：开始会话
//   asr.appendAudio(pcm, pcm.length);                    // 4. 持续喂 16k/16bit/mono PCM
//   asr.stop();                                          // 5. 抬起语音键：冲刷收尾
//   //    中间/最终结果经 'intermediate'/'final' 事件返回；
//   //    会话结束经 'state' 事件（FINISHED/FAILED/CANCELLED）通知
//   asr.destroy();                                       // 6. 退出前销毁
//
// 【音频格式】16kHz / 16bit / 单声道 / 小端 裸 PCM（与 uMouseSdk 的 'audio'
//   事件输出一致，可直接对接）。任意大小喂入均可，库内部按引擎要求分帧
//   （讯飞 1280B/40ms，其余 3200B/100ms）。
//
// 【线程契约】
//   - atr_* 线程安全，可从任意线程调用；同一句柄的 start/stop/cancel 建议
//     由同一调用方串行发起。
//   - 回调默认在库内部线程触发。唯一例外：start() 产生的首个
//     'state'(CONNECTING) 在调用线程内同步执行。
//   - 请勿在任何回调内阻塞或调用 destroy()；回调内可调用 cancel()/stop()。
//   - 回调收到的字符串仅在回调返回前有效，需要保留请自行拷贝（EventEmitter
//     透传的均为 JS string，已拷贝，无需处理）。
//   - destroy() 会等待库内部线程退出后才返回。
//
// 【会话状态机】'state' 事件参数 / state() 返回值：
//   0 IDLE 尚未开始/已结束并复位 → 1 CONNECTING 正在建立连接 →
//   2 CONNECTED 可发送音频 →（会话中掉线 3 DISCONNECTED 自动重连）→
//   4 FINISHED 正常结束 | 5 FAILED 失败（网络/引擎）| 6 CANCELLED 主动中止
//
// 【错误码】API 返回值与 'error' 事件的 code：
//   0=OK；-1=INVALID_PARAM（参数空/JSON 解析失败/字段非法）；
//   -2=INVALID_STATE（如未 start 即 stop）；-3=NO_ENGINE（未配置引擎或路由失败）；
//   -4=NOT_VOICING（会话未在进行中喂音频）；-5=NETWORK（连接失败/超重连上限）；
//   -6=ENGINE（引擎侧错误，message 可能附带引擎错误码）；
//   -7=TIMEOUT（结束帧后等最终结果超时）；-8=INTERNAL（不应出现，出现请反馈）
//
// 事件（EventEmitter，在库内部线程触发；不要在事件处理里做重活或长阻塞）:
//   'state'         (state)      ATR_STATE_*，见上方状态机
//   'intermediate'  (text)       中间识别结果（覆盖式更新）
//   'final'         (text)       最终结果（讯飞为多次结果的累积文本；
//                                Dotcws/Deepgram 为该条消息的文本）
//   'raw'           (json)       引擎下发的原始 JSON 报文（调试/扩展用）
//   'error'         (code, msg)  错误（code 见上方错误码表）
'use strict';
const fs = require('fs');
const path = require('path');
const koffi = require('koffi');
const { EventEmitter } = require('events');

const LIB_NAMES = {
  win32: 'AsrTools.dll',
  linux: 'libAsrTools.so',
  darwin: 'libAsrTools.dylib',
};

/* 错误码/状态码（与 AsrTools C ABI 保持一致） */
const ATR_OK = 0;
const ATR_STATE = {
  IDLE: 0, CONNECTING: 1, CONNECTED: 2, DISCONNECTED: 3,
  FINISHED: 4, FAILED: 5, CANCELLED: 6,
};
const ATR_ERR = {
  OK: 0, INVALID_PARAM: -1, INVALID_STATE: -2, NO_ENGINE: -3,
  NOT_VOICING: -4, NETWORK: -5, ENGINE: -6, TIMEOUT: -7, INTERNAL: -8,
};
/* 日志级别（setLogCallback 回调的 level）：0=debug 1=info 2=warn 3=error */
const ATR_LOG = { DEBUG: 0, INFO: 1, WARN: 2, ERROR: 3 };

/* 回调原型与回调结构体（与 AsrTools C ABI 一致）。模块级注册一次：
 * koffi.proto/struct 的类型名进程内全局，放构造器里会导致同进程第二次
 * new AsrTools() 抛 "Duplicate type name"（重启流程/多测试场景会踩）。 */
const ON_STATE_FN = koffi.proto('void atr_on_state_fn(void *user_data, int state)');
const ON_TEXT_FN = koffi.proto('void atr_on_text_fn(void *user_data, const char *text)');
const ON_RAW_FN = koffi.proto('void atr_on_raw_fn(void *user_data, const char *json)');
const ON_ERROR_FN =
  koffi.proto('void atr_on_error_fn(void *user_data, int code, const char *message)');
const ON_LOG_FN =
  koffi.proto('void atr_on_log_fn(void *user_data, int level, const char *message)');

const CALLBACKS_STRUCT = koffi.struct('atr_callbacks', {
  size: 'size_t',
  user_data: 'void *',
  on_state: koffi.pointer(ON_STATE_FN),
  on_intermediate: koffi.pointer(ON_TEXT_FN),
  on_final: koffi.pointer(ON_TEXT_FN),
  on_raw: koffi.pointer(ON_RAW_FN),
  on_error: koffi.pointer(ON_ERROR_FN),
});

class AsrTools extends EventEmitter {
  /** 创建 ASR 会话句柄（回调已内置为 EventEmitter 事件）。
   *  optionsJson（可省略，字段均可缺省）：
   *    {
   *      "log_level": 2,               // 0..3，默认 2(WARN)
   *      "connect_timeout_ms": 8000,   // 单次连接超时，默认 8000
   *      "max_reconnects": -1,         // 会话内最大重连次数，-1 无限（默认）
   *      "grace_after_ending_ms":8000, // 结束帧后等最终结果的宽限，默认 8000
   *      "tls_ca_file": "",            // CA 证书束路径；空=自动（Win 用系统证书库，
   *                                    // Linux/macOS 自动探测系统路径）
   *      "tls_verify": true            // 是否校验服务器证书（不建议关闭）
   *    }
   *  JSON 非法时抛异常（atr_create 返回 NULL）。 */
  constructor(optionsJson, libPath) {
    super();
    const name = LIB_NAMES[process.platform];
    if (!name) throw new Error(`unsupported platform: ${process.platform}`);
    const libFile = libPath || process.env.ATR_LIB_PATH ||
      path.join(__dirname, '..', 'lib', name);
    if (!fs.existsSync(libFile)) {
      throw new Error(`AsrTools library not found: ${libFile}（先运行 npm run copy-dlls）`);
    }
    this._lib = koffi.load(libFile);

    /* API 函数（12 个导出全覆盖；atr_set_callbacks 在 clearCallbacks 惰性解析） */
    this._atr_version = this._lib.func('const char *atr_version()');
    this._atr_create = this._lib.func(
      'void *atr_create(const atr_callbacks *callbacks, const char *options_json)');
    this._atr_destroy = this._lib.func('void atr_destroy(void *h)');
    this._atr_set_engine_config =
      this._lib.func('int atr_set_engine_config(void *h, const char *engines_json)');
    this._atr_start = this._lib.func('int atr_start(void *h, const char *params_json)');
    this._atr_append_audio =
      this._lib.func('int atr_append_audio(void *h, const uint8_t *pcm, int len)');
    this._atr_stop = this._lib.func('int atr_stop(void *h)');
    this._atr_cancel = this._lib.func('int atr_cancel(void *h)');
    this._atr_state = this._lib.func('int atr_state(void *h)');
    this._atr_last_error = this._lib.func('const char *atr_last_error(void *h)');
    this._atr_set_log_callback = this._lib.func(
      'int atr_set_log_callback(void *h, atr_on_log_fn *fn, void *user_data)');
    this._logCb = null;

    /* koffi 回调（保存引用防 GC） */
    this._cbs = {
      on_state: koffi.register((ud, state) => this.emit('state', state),
        koffi.pointer(ON_STATE_FN)),
      on_intermediate: koffi.register(
        (ud, text) => this.emit('intermediate', text), koffi.pointer(ON_TEXT_FN)),
      on_final: koffi.register(
        (ud, text) => this.emit('final', text), koffi.pointer(ON_TEXT_FN)),
      on_raw: koffi.register(
        (ud, json) => this.emit('raw', json), koffi.pointer(ON_RAW_FN)),
      on_error: koffi.register(
        (ud, code, message) => this.emit('error', code, message),
        koffi.pointer(ON_ERROR_FN)),
    };
    const cbs = {
      size: koffi.sizeof(CALLBACKS_STRUCT),
      user_data: null,
      on_state: this._cbs.on_state,
      on_intermediate: this._cbs.on_intermediate,
      on_final: this._cbs.on_final,
      on_raw: this._cbs.on_raw,
      on_error: this._cbs.on_error,
    };

    this._handle = this._atr_create(cbs, optionsJson || null);
    if (!this._handle) throw new Error('atr_create failed (invalid options json?)');
  }

  /** 库版本号字符串，如 "0.1.0" */
  version() { return this._atr_version(); }

  /** 注入引擎配置（服务器下发格式，含各引擎连接参数与凭据）：
   *  {
   *    "default": "engine_id_1",
   *    "list": [
   *      { "id":   "engine_id_1",
   *        "type": "xunfei_cn",        // xunfei_cn | xunfei_global | dotcws |
   *                                     // DotcwsAsr(=deepgram 别名) | deepgram
   *        "config": {
   *            "url": "<wss 地址，服务方下发>",
   *            "url_niche": "<小语种 wss 地址，可选>",
   *            "appid": "<appid>", "apikey": "<apikey>",
   *            "apisecret": "<apisecret>"                  // 讯飞系凭据
   *        },
   *        "func": {                    // 按 功能+语言+口音 路由到该引擎（可省）
   *            "input":    ["zh_cn,mandarin", "en_us,mandarin"],
   *            "translate":["ru-ru,mandarin"]
   *        }
   *      }
   *    ]
   *  }
   *  可多次调用（整体替换之前的配置）。会话进行中调用返回 -2(INVALID_STATE)；
   *  无有效引擎条目返回 -3(NO_ENGINE)。返回 0=成功。
   *  ⚠ 凭据（appid/apikey/apisecret）属敏感信息：由服务方下发给宿主运行时
   *  加载，不要硬编码进代码、写进日志或提交到版本库。 */
  setEngineConfig(enginesJson) {
    return this._atr_set_engine_config(this._handle, enginesJson);
  }

  /** 开始一次识别会话（对应"按下语音键"）。返回 0=已启动（连接在后台异步
   *  建立，状态经 'state' 事件上报）。paramsJson 字段均可省略：
   *    {
   *      "func": "input",           // input | ai | translate | search（引擎路由用）
   *      "lang": "zh_cn",           // 语言（zh_cn/en_us/ja_jp/... 按引擎支持）
   *      "accent": "mandarin",      // 口音（mandarin/cantonese/minnanese/...）
   *      "ridPunctuation": false,   // true=讯飞去标点（ptt=0）
   *      "characters": "",          // "zh-hk" 时讯飞输出繁体/Dotcws 标记繁体
   *      "uniqueId": "unknown"      // Dotcws userid
   *    }
   *  默认 zh_cn/mandarin。 */
  start(paramsJson) { return this._atr_start(this._handle, paramsJson || '{}'); }

  /** 追加音频（16k/16bit/mono/LE 裸 PCM，任意长度，随时可调）。
   *  仅在 start() 之后、会话结束前接受，否则返回 -4(NOT_VOICING)。
   *  pcmBuffer: Buffer/Uint8Array；len 缺省取整段。 */
  appendAudio(pcmBuffer, len) {
    return this._atr_append_audio(this._handle, pcmBuffer, len ?? pcmBuffer.length);
  }

  /** 结束一次识别会话（对应"抬起语音键"）。异步：冲刷剩余音频、发结束帧、
   *  等引擎最终结果；结束时经 'state'(FINISHED) 通知。重复调用返回
   *  -2(INVALID_STATE)。"stopRecording 后延迟 1~1.5s 再 stop"的编排在本 demo
   *  由 voice-agent.js 负责（等 ASR 尾部 final）。 */
  stop() { return this._atr_stop(this._handle); }

  /** 立即中止会话：丢弃缓冲、不发结束帧、直接断开；经 'state'(CANCELLED)
   *  通知。用于出错/取消兜底。 */
  cancel() { return this._atr_cancel(this._handle); }

  /** 查询当前状态（ATR_STATE_*，见文件头状态机） */
  state() { return this._atr_state(this._handle); }

  /** 最近一次错误描述（无错误返回空串）。返回值到本句柄下一次 API 调用前
   *  有效——立即使用或拷贝，不要存引用。 */
  lastError() { return this._atr_last_error(this._handle); }

  /** 注册库内部日志回调（连接/重连/引擎交互，库内部线程触发）；
   *  cb(level, message)，level 见 ATR_LOG（0..3）。传 null 摘除。 */
  setLogCallback(cb) {
    if (this._logCb) {
      try { koffi.unregister(this._logCb); } catch (e) { /* already unregistered */ }
      this._logCb = null;
    }
    if (cb) {
      this._logCb = koffi.register((ud, level, message) => cb(level, message),
        koffi.pointer(ON_LOG_FN));
    }
    return this._atr_set_log_callback(this._handle, this._logCb, null);
  }

  /** 摘除全部回调（退出序列第一步：库线程停止进入 JS；配合事件循环消化在途
   * 投递后再 destroy——与 umouse-sdk.js 的 unregisterCallbacks 同一退出契约） */
  clearCallbacks() {
    if (!this._handle) return;
    if (!this._atr_set_callbacks) {
      this._atr_set_callbacks =
        this._lib.func('int atr_set_callbacks(void *h, const atr_callbacks *callbacks)');
    }
    const empty = koffi.alloc(CALLBACKS_STRUCT, 1);
    koffi.encode(empty, CALLBACKS_STRUCT, {
      size: koffi.sizeof(CALLBACKS_STRUCT),
      user_data: null,
      on_state: null,
      on_intermediate: null,
      on_final: null,
      on_raw: null,
      on_error: null,
    });
    this._atr_set_callbacks(this._handle, empty);
    this.setLogCallback(null);
  }

  destroy() {
    if (this._handle) {
      this._atr_destroy(this._handle);
      this._handle = null;
    }
    for (const k of Object.keys(this._cbs || {})) {
      try { koffi.unregister(this._cbs[k]); } catch (e) { /* already unregistered */ }
    }
    if (this._logCb) {
      try { koffi.unregister(this._logCb); } catch (e) { /* already unregistered */ }
      this._logCb = null;
    }
  }
}

module.exports = { AsrTools, ATR_STATE, ATR_ERR, ATR_OK, ATR_LOG };
