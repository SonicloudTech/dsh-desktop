// bindings/screentool.cjs —— screentool 截图客户端库的 koffi FFI 绑定
// 库路径优先级: 构造参数 > 环境变量 SCT_LIB_PATH > <deps>/lib/screentool/<平台>/
// 本文件注释即接口参考（完整契约见交付包 include/screentool.h；此处只覆盖
// 已绑定的函数）。载荷布局: win32 = screentool.dll + helper/ 整棵 Qt 目录，
// helper 路径由宿主经 setHelperPath 下发（sct_set_helper_path）。
//
// 【职责】screentool.dll 是宿主侧客户端：拉起/连接独立进程 helper
//   （screenhelper.exe，自带 Qt5 运行库，勿与宿主运行目录混放）、封装 IPC
//   帧协议、透传 helper 事件。全部截图 UI（选区/标注/贴图/滚动）在 helper
//   进程内完成；本库不含任何截图逻辑。
//
// 【典型调用序列】（screentool.ts 控制器是完整范例）
//   const sct = new ScreenTool();               // sct_create + 挂事件/日志回调
//   sct.setHelperPath('…/helper/screenhelper.exe');
//   sct.connectAsync(5000);                     // 结果经 connected/connect_failed 事件
//   sct.startCapture('mouse');                  // 首次触发自动拉起 helper
//   … 事件经 'event' 上抛（见下）
//   sct.close('close_now');                     // sct_shutdown + sct_destroy
//
// 【线程契约】事件/日志回调在库内部线程（IPC 读取/连接线程）触发：
//   - 蹦床已在回调内完成 event_json 与 payload 的拷贝（回调返回后原指针
//     失效），监听器可安全异步留存使用；
//   - 请勿在监听器内阻塞、等待网络或调用 close()——koffi 的跨线程回调是
//     库线程阻塞等宿主执行完，阻塞监听器会卡住 SDK 的 IPC 读线程并触发
//     看门狗误判 helper 假死；
//   - sct_* 接口本身线程安全，可从任意线程调用；任何管道写都有 1.5s 上限。
//
// 【返回值约定】int 返回值为错误码 SCT_ERR（见下）；SCT_OK=0 只表示已受理，
//   异步结果（连接/截图/服务配置）一律经事件上报。
//
// 【退出契约】close(pinsPolicy) = sct_shutdown(≤1.5s 管道写上限) →
//   sct_destroy（立即返回：先摘全部 C 侧回调、打断阻塞 IO、detach 线程）→
//   koffi.unregister。适合进程即将退出的宿主 teardown；需要"等待内部线程
//   全部结束后再注销回调/卸载库"的严格路径（sct_destroy_wait）须在 worker
//   线程调用且保持事件循环可运行——本绑定未封装，见交付头文件线程契约。
//
// 【红线】事件 JSON 与载荷可能含服务 token、结果链接、图片与识别文本：
//   调用方（宿主控制器）只按 type 路由与记录，不得把载荷写入日志。
'use strict';
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const koffi = require('koffi');

// koffi.proto 的类型名进程内全局，必须在模块顶层声明（同进程二次加载不炸）；
// proto 签名里的函数名即注册的回调类型名，须与 C 头文件的 typedef 同名。
const SCT_ON_EVENT_FN = koffi.proto(
  'void sct_on_event_fn(void *user, const char *event_json, const uint8_t *payload, int payload_len)');
const SCT_ON_LOG_FN = koffi.proto(
  'void sct_on_log_fn(void *user, int level, const char *message)');

/* 错误码（sct_* 返回值；SCT_OK 只表示已受理，异步结果经事件上报） */
const SCT_ERR = {
  OK: 0, INVALID_PARAM: -1, NOT_CONNECTED: -2, BUSY: -3,
  IO: -4, INTERNAL: -5, REFUSED: -6,
};

/* 日志级别（'log' 事件的 level 参数） */
const SCT_LOG = { DEBUG: 0, INFO: 1, WARN: 2, ERROR: 3 };

class ScreenTool extends EventEmitter {
  /**
   * @param {string} [libPath] 库文件绝对路径；省略时取 SCT_LIB_PATH 或
   *   包内载荷默认（本绑定唯一被宿主采用的入口——device-sdk 装载器会先
   *   设好 SCT_LIB_PATH 以穿透 asar 归档路径）。
   */
  constructor(libPath) {
    super();
    const name = process.platform === 'darwin' ? 'libscreentool.dylib' : 'screentool.dll';
    const libFile = libPath || process.env.SCT_LIB_PATH ||
      path.join(__dirname, '..', 'lib', 'screentool', process.platform, name);
    if (!fs.existsSync(libFile)) {
      throw new Error(`screentool library not found: ${libFile}`);
    }
    this._lib = koffi.load(libFile);
    const f = this._lib;
    this._version = f.func('const char *sct_version()');
    this._strerror = f.func('const char *sct_strerror(int rc)');
    this._create = f.func('void *sct_create()');
    this._destroy = f.func('void sct_destroy(void *h)');
    this._set_event_callback =
      f.func('int sct_set_event_callback(void *h, sct_on_event_fn *fn, void *user)');
    this._set_log_callback =
      f.func('int sct_set_log_callback(void *h, sct_on_log_fn *fn, void *user)');
    this._set_helper_path =
      f.func('int sct_set_helper_path(void *h, const char *utf8_exe_path)');
    this._connect_async = f.func('int sct_connect_async(void *h, int timeout_ms)');
    this._is_connected = f.func('int sct_is_connected(void *h)');
    this._start_capture = f.func('int sct_start_capture(void *h, const char *trigger)');
    this._query_state = f.func('int sct_query_state(void *h)');
    this._set_config = f.func('int sct_set_config(void *h, const char *utf8_json)');
    this._set_theme = f.func('int sct_set_theme(void *h, const char *theme_name)');
    this._set_app_icon = f.func('int sct_set_app_icon(void *h, const char *utf8_icon_path)');
    this._shutdown = f.func('int sct_shutdown(void *h, const char *pins_policy)');

    this._handle = this._create();
    if (!this._handle) throw new Error('sct_create failed (out of memory)');

    // 事件蹦床：const char* 由 koffi 转为 string；payload 是不透明 External，
    // 必须在蹦床内 koffi.decode 拷贝（word_result 的 DOCX 上限 50MiB——一次
    // 拷贝几十毫秒属预期）。监听器抛错只降级为日志，绝不向库线程传播。
    this._eventCb = koffi.register((user, json, payload, payloadLen) => {
      let data = null;
      try {
        if (payload && payloadLen > 0)
          data = Buffer.from(koffi.decode(payload, 'uint8_t', payloadLen));
        this.emit('event', json, data);
      } catch (e) {
        this.emit('log', 3, `event trampoline error: ${e.message}`);
      }
    }, koffi.pointer(SCT_ON_EVENT_FN));
    this._logCb = koffi.register((user, level, message) => {
      try { this.emit('log', level, message); } catch (e) { /* 库线程内无法再兜底 */ }
    }, koffi.pointer(SCT_ON_LOG_FN));
    this._set_event_callback(this._handle, this._eventCb, null);
    this._set_log_callback(this._handle, this._logCb, null);
  }

  /** 库版本号（如 "1.3.0"）。 */
  version() { return this._version(); }

  /** 错误码描述。 */
  strerror(rc) { return this._strerror(rc); }

  /** 当前是否已连接 helper。 */
  isConnected() { return this._is_connected(this._handle) !== 0; }

  /**
   * 设置 helper 可执行文件绝对路径（UTF-8）。设置后未连接时的
   * connectAsync/startCapture 会自动拉起 helper。返回错误码。
   * @param {string} utf8ExePath helper/screenhelper.exe 绝对路径
   */
  setHelperPath(utf8ExePath) { return this._set_helper_path(this._handle, utf8ExePath); }

  /**
   * 异步连接（不阻塞调用线程）：先连既有 helper，失败则拉起并每 200ms 重试
   * 至 timeoutMs。结果经 connected / connect_failed 事件上报；已连接时同步
   * 补发一次 connected 并返回 SCT_OK。返回错误码（只表示受理）。
   * @param {number} [timeoutMs] 连接超时毫秒
   */
  connectAsync(timeoutMs = 5000) { return this._connect_async(this._handle, timeoutMs); }

  /**
   * 触发一次截图（对应鼠标截图键）。trigger 仅允许字母数字与 _-.（如
   * "mouse"/"ui"）。截图进行中返回 SCT_ERR.BUSY（宿主应忽略重复触发）；
   * 未连接但已设 helper 路径时自动拉起并补发本次触发。
   * @param {string} [trigger] 触发来源标识
   */
  startCapture(trigger = 'ui') { return this._start_capture(this._handle, trigger); }

  /**
   * 查询 helper 状态（pins_alive/capturing/helper_ver）；结果经
   * state_report 事件返回。返回错误码。
   */
  queryState() { return this._query_state(this._handle); }

  /**
   * 运行期配置下发（需已连接）。顶层字段增量合并，services 字段整体替换
   * （每次重连都要重发完整快照，客户端不缓存授权）；回执经 services_changed
   * 事件确认各项可用状态。json 必须是合法 JSON 对象且顶层不得携带 "type"。
   * 仅改 lang/主题等时省略 services 保留授权；{"services":{}} 撤销全部。
   * 【红线】token/结果链接不落日志——调用方只按事件 type 路由。
   * @param {string} utf8Json 完整配置 JSON 字符串
   */
  setConfig(utf8Json) { return this._set_config(this._handle, utf8Json); }

  /**
   * 主题热切（"electron" | "electron-dark"）；立即生效于已开窗口。
   * @param {string} themeName 主题名
   */
  setTheme(themeName) { return this._set_theme(this._handle, themeName); }

  /**
   * helper 进程窗口/任务栏图标：支持 png/ico 路径；Windows 下也接受 .exe
   * 路径（抽内嵌图标——传宿主进程自身 exe 路径即复用应用图标）。
   * @param {string} utf8IconPath 图标文件或 exe 绝对路径；空串恢复默认
   */
  setAppIcon(utf8IconPath) { return this._set_app_icon(this._handle, utf8IconPath); }

  /**
   * 请求 helper 退出并销毁句柄（进程退出前的 teardown，契约见文件头
   * 【退出契约】）。pins_policy = "close_now"（连同贴图一起关闭）|
   * "keep_detached"（helper 游离保贴图存活，宿主重启后可重连复用）。
   * @param {string} [pinsPolicy] 贴图处置策略
   */
  close(pinsPolicy = 'close_now') {
    try { this._shutdown(this._handle, pinsPolicy); } catch (e) {
      this.emit('log', 3, `sct_shutdown error: ${e.message}`);
    }
    this._destroy(this._handle);
    this._handle = null;
    // sct_destroy 先摘全部 C 侧回调再 detach 线程，此时注销蹦床已无在途
    // 新投递；koffi 引用随之可回收。
    for (const cb of [this._eventCb, this._logCb]) {
      if (cb) { try { koffi.unregister(cb); } catch (e) { /* already unregistered */ } }
    }
    this._eventCb = null;
    this._logCb = null;
  }
}

module.exports = { ScreenTool, SCT_ERR, SCT_LOG };
