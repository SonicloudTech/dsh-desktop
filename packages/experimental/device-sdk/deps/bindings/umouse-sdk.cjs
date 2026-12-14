// bindings/umouse-sdk.js —— uMouseSdk 的 koffi FFI 绑定（Node/Electron）
// 库路径优先级: 构造参数 > 环境变量 UMSDK_LIB_PATH > <electron>/lib/<平台库名>
//
// 本文件注释即完整接口参考（可不分发头文件）。覆盖全部 36 个导出接口。
//
// 【职责】打通 USB(2.4G 接收器)/BLE 两种传输，解析设备协议并输出：原始
//   按键事件（键+动作，无业务映射）、设备信息/DPI/会议等离散事件、PCM 音频
//   （16k/16bit/mono）。业务逻辑（哪个键做什么、音频如何识别）由宿主实现。
//
// 【典型调用序列】（main.js / cli-smoke.js 是完整范例）
//   const sdk = new UMouseSdk();
//   sdk.enableCrashReport(1);              // 可选（默认开）
//   sdk.setUsbConfig({...}) / setBleConfig({...})   // 可选：接入非默认设备
//   sdk.setWorkMode(UM_MODE.RAW);          // 可选：仅识别模式（见 RAW 三件套）
//   sdk.on('message', ...); sdk.on('audio', ...);   // 先挂事件再启动
//   sdk.start(1);                          // 注册回调 + um_sdk_init(debug)
//   ... sdk.setChannelPref(UM_CHAN.BLE);   // 运行中可切通道偏好
//   sdk.unregisterCallbacks(); sdk.stop(); // 退出（顺序契约见 unregisterCallbacks）
//
// 【返回值约定】命令/配置类接口（setUsbConfig/writeRaw/setDpi/meeting×4/
//   setChannelPref/setAudioOutputMode/setWorkMode）返回 1=已设置/已下发，
//   0=失败（未连接/参数非法/时机不对），不是错误码表；各方法注释标明时机。
//
// 【device_id 语义】v0.3.0 多设备：device_id = 设备 SN（识别完成后上抛；
// 超时回退临时身份 usb-xxxx/ble-<mac>）。回调首参均为 device_id；命令类方法
// 可传可选 deviceId（多台在线必须指定；null/省略 = 唯一在线设备的兼容路径）。
// deviceCount/deviceId(i)/connectionMode(id) 枚举在线设备列表。
//
// 【会议独占】全局同一时刻只允许一台设备处于会议中：会议期间其它设备的
//   会议指令被 SDK 拦截（返回 0 + message 事件 {"type":"meetingBusy","owner":SN}）。
//
// 【线程契约】事件回调在 SDK 内部读线程触发：
//   - 请勿在回调内阻塞、勿调用 stop()（um_sdk_close）；
//   - 回调内可安全调用查询类接口（deviceCount/connectionMode 等）；
//   - audio/rawFrame 的 Buffer 已由蹦床从 koffi External 同步解码拷贝
//     （回调返回后原指针失效），监听器内可安全异步留存使用；
//   - um_* 接口本身线程安全，可从任意线程调用。
//
// 【message 事件 JSON 协议】统一结构 {"type":"...", ...}：
//   1) 按键  {"type":"keyEvent","key":"<key>","action":"<action>","index":<N>}
//      key: "speech"|"translation"|"m"|"ai"|"capture"|"raw"
//      action: "down"|"up"|"hold"|"click"（speech/translation/ai: down/up，
//              ai 另有 click；m: down/hold/up；capture: click）
//      index: M 键专用（第几个 M 键，1 起），非 M 键为 0
//      raw（v0.4.17）: SDK 未接入键型的原始键值透传，附 "code":<N>（=data[5]
//              十进制原值）；action 按协议配对惯例推断（奇码=down、偶码=up），
//              宿主可按 code 自行配对/覆盖语义（真机已见 0x57/58、0x5B/5C、
//              0x45/46、0x47/48 四对）。心跳/电量/DPI/会议码不上抛
//   2) 设备信息（随心跳/音频上报）
//      {"type":"deviceInfo","sn":"...","battery":50,"deviceType":"usb","status":"normal"}
//      status（v0.4.11）：会议状态 normal/meeting，恒随帧下发。会议中 3s 无音频
//      流入（设备复位/静默退出但链路未断）SDK 断流看门狗裁决 status 回 normal，
//      不补发 meetingDestroyed——续会还是结束由宿主决策。详见 umouse_sdk.h 协议第 2 条。
//   3) DPI 状态广播（与 setDpi 无关：固件不回执软件设置，见 setDpi 注释；
//      仅硬件 DPI 键切档、连接建立与模式切换时触发，常连发 2~3 帧）
//      {"type":"dpiChanged","level":2}
//   4) 会议（meetingCreate/Destroy 的异步结果）
//      {"type":"meetingCreated"} / {"type":"meetingDestroyed"}
//      {"type":"meetingBusy","owner":"<SN>"}    会议被 owner 设备独占，本设备的
//                          会议指令被 SDK 拦截（返回值同时为 0）。v0.4.0 起
//                          每设备独立解析管线，会议冲突仅此一种形态
//   5) 队列健康（device_id 为空=全局事件）{"type":"queueOverflow","evicted":<N>,"dropped":<M>}
//      evicted=本周期因宿主消费不及时被淘汰的音频/原始帧数（实时流泄压，属正常
//      防护，恢复消费即停）；dropped=被丢弃的离散事件数（宿主长时间卡死才会
//      出现，须排查消费端）。丢弃期间限流上报（每 5s 至多一条）。
//   6) SDK 告警（统一信封，v0.4.6；device_id 为空=全局事件）：text 可直接显示，
//      按 code 细分处理。当前 code：
//      - pairingBroken   BLE 配对失效（删设备重配即愈，SDK 已隔离端点 5 分钟）
//                        data: {endpoint,address,name}（坏态读不到 SN，名称取
//                        系统配对缓存）
//      - deviceCountHigh 在线设备总数超限（默认 >6 台） data: {total,limit}
//      - bleLinkHigh     在线 BLE 链路数超限（默认 >1 条，即第 2 条起）——多活链
//                        挤占射频调度，部分固件（Telink/ADPCM 族）语音将严重丢音，
//                        建议减链或改 USB/2.4G  data: {ble,limit}
//      越界各上抛一次（闩锁防重复），回落后再越界会重新上抛。
//      {"type":"warning","code":"...","text":"...","data":{...}}
//
// 事件（EventEmitter，回调在 SDK 内部线程触发，koffi 负责跨线程投递）:
//   'connected'    (connMode)   0=USB 1=BLE
//   'disconnected' (connMode)
//   'message'      (jsonStr)    见上方 JSON 协议
//   'audio'        (Buffer,len) 16k/16bit/mono PCM（setAudioOutputMode(RAW) 时为
//                  原始编码块。PCM 模式内置解码覆盖 ADPCM/SBC 等主流源格式，
//                  宿主拿到的恒为解码后 16k PCM，无需关心设备音频芯片差异）
//   'rawFrame'     (Buffer,len,conn) 原始帧（RAW 规则全帧透传；FULL 规则每台
//                  设备亦对称透传，v0.4.0 起——FULL 下也可旁路监听原始帧）
//
// 【RAW 模式接入新设备三件套】全部必须 start() 前调用（init 时快照注入）:
//   sdk.setWorkMode(UM_MODE.RAW)                      // init 前锁定
//   sdk.registerUsbBuildProbe(maxLen => Buffer|null)  // USB 握手查询指令
//   sdk.registerUsbValidateResp(buf => bool)          // 握手回应校验
//   （BLE 侧对应 registerBleMatchDevice((name, mac) => bool)；
//    RAW 下发命令用 writeRaw，音频解码自行处理或 setAudioOutputMode(RAW) 后
//    从 'audio' 事件取原始块）
//   多规则接入不同型号（v0.3.0）：以上三个 register 均有 For 变体
//   （registerUsbBuildProbeFor / registerUsbValidateRespFor /
//    registerBleMatchDeviceFor，首参 rule_id）。全局版绑定默认规则，For 版
//    须与 setUsbConfigFor/setBleConfigFor/addUsbMatch 注册的规则配对——
//    快照在 init 时统一收取，同样必须 start() 前完成。
'use strict';
const fs = require('fs');
const path = require('path');
const koffi = require('koffi');
const { EventEmitter } = require('events');

const LIB_NAMES = {
  win32: 'uMouseSdk.dll',
  linux: 'libuMouseSdk.so',
  darwin: 'libuMouseSdk.dylib',
};

/* 连接方式（connected/disconnected 事件参数） */
const UM_CONN = { USB: 0, BLE: 1 };
/* 音频输出模式（setAudioOutputMode）：PCM=解码后 16k/16bit/mono（默认，
 * 内置解码覆盖 ADPCM/SBC 等主流源格式）；RAW=原始编码累积块（每 256B 一块，
 * 解码由宿主处理） */
const UM_AUDIO = { PCM: 0, RAW: 1 };
/* 工作模式（setWorkMode，start 前生效）：FULL=完整协议解析（默认）；
 * RAW=仅识别，透传原始帧（'rawFrame' 事件），宿主自行解析协议 */
const UM_MODE = { FULL: 0, RAW: 1 };
/* 通道偏好（setChannelPref，start 后运行时可切）：AUTO=USB 优先静默转 BLE
 * （默认）；USB=仅 2.4G 接收器；BLE=仅蓝牙（接收器在位导致 USB 假在线时用） */
const UM_CHAN = { AUTO: 0, USB: 1, BLE: 2 };

/* 回调原型与配置结构体（与 uMouseSdk C ABI 一致）。模块级注册一次：
 * koffi.proto/struct 的类型名进程内全局，放构造器里会导致同进程第二次
 * new UMouseSdk() 抛 "Duplicate type name"（重启流程/多测试场景会踩）。 */
const ON_CONN_FN = koffi.proto('void um_on_conn(const char *device_id, int conn_mode)');
const ON_MSG_FN = koffi.proto('void um_on_msg(const char *device_id, const char *json)');
const ON_AUDIO_FN =
  koffi.proto('void um_on_audio(const char *device_id, const uint8_t *pcm, int len)');
const ON_RAW_FRAME_FN = koffi.proto(
  'void um_on_raw_frame(const char *device_id, const uint8_t *data, int len, int conn)');
const USB_BUILD_PROBE_FN = koffi.proto('int um_usb_build_probe(uint8_t *out, int max_len)');
const USB_VALIDATE_RESP_FN = koffi.proto('int um_usb_validate_resp(const uint8_t *buf, int len)');
const BLE_MATCH_FN = koffi.proto('int um_ble_match_device(const char *name, const char *address)');
const DEVICE_SN_PROBE_FN = koffi.proto(
  'int um_device_sn_probe(const char *rule_id, const uint8_t *data, int len, char *out_sn, int out_cap)');
/* "_for" 变体（按 rule_id 绑定，v0.3.0 多规则）：EX 回调首参为 rule_id，
 * 蹦床按 ruleId → JS 处理器表分发，写法与全局版同构。 */
const USB_BUILD_PROBE_EX_FN = koffi.proto(
  'int um_usb_build_probe_ex(const char *rule_id, uint8_t *out, int max_len)');
const USB_VALIDATE_RESP_EX_FN = koffi.proto(
  'int um_usb_validate_resp_ex(const char *rule_id, const uint8_t *buf, int len)');
const BLE_MATCH_EX_FN = koffi.proto(
  'int um_ble_match_device_ex(const char *rule_id, const char *name, const char *address)');

const UM_USB_CONFIG = koffi.struct('um_usb_config', {
  vid: 'uint16_t',
  pid: 'uint16_t',
  iface: 'int32_t',
  report_id: 'uint8_t',
});
const UM_USB_MATCH = koffi.struct('um_usb_match', {
  vid: 'uint16_t',
  pid: 'uint16_t',
  iface: 'int32_t',
  report_id: 'uint8_t',
});
const UM_BLE_CONFIG = koffi.struct('um_ble_config', {
  name: 'const char *',
  mac_prefix: 'const char *',
  service: 'const char *',
  characteristic: 'const char *',
});

class UMouseSdk extends EventEmitter {
  constructor(libPath) {
    super();
    const name = LIB_NAMES[process.platform];
    if (!name) throw new Error(`unsupported platform: ${process.platform}`);
    const libFile = libPath || process.env.UMSDK_LIB_PATH ||
      path.join(__dirname, '..', 'lib', name);
    if (!fs.existsSync(libFile)) {
      throw new Error(`uMouseSdk library not found: ${libFile}（先运行 npm run copy-dlls）`);
    }
    this._lib = koffi.load(libFile);

    /* API 函数（36 个导出全覆盖） */
    this._um_version = this._lib.func('const char *um_sdk_version()');
    this._um_init = this._lib.func('void um_sdk_init(int debug)');
    this._um_close = this._lib.func('void um_sdk_close()');
    this._um_enable_crash_report = this._lib.func('void um_enable_crash_report(int enable)');
    this._um_set_audio_output_mode = this._lib.func('int um_set_audio_output_mode(int mode)');
    this._um_set_work_mode = this._lib.func('int um_set_work_mode(int mode)');
    this._um_set_usb_config = this._lib.func(
      'int um_set_usb_config(const char *rule_id, um_usb_config *cfg)');
    this._um_set_ble_config = this._lib.func(
      'int um_set_ble_config(const char *rule_id, um_ble_config *cfg)');
    this._um_set_channel_pref = this._lib.func('int um_set_channel_pref(int pref)');
    this._um_set_channel_pref_for =
      this._lib.func('int um_set_channel_pref_for(const char *device_id, int pref)');
    this._um_set_audio_source =
      this._lib.func('int um_set_audio_source(const char *device_id)');
    this._um_get_audio_source = this._lib.func('const char *um_get_audio_source()');
    this._um_set_work_mode_for =
      this._lib.func('int um_set_work_mode_for(const char *rule_id, int mode)');
    this._um_set_device_limit =
      this._lib.func('int um_set_device_limit(const char *rule_id, int max_devices)');
    this._um_register_device_sn_probe =
      this._lib.func('void um_register_device_sn_probe(const char *rule_id, um_device_sn_probe *cb)');
    this._um_usb_add_match =
      this._lib.func('int um_usb_add_match(const char *rule_id, um_usb_match *m)');
    this._um_register_connected =
      this._lib.func('void um_register_connected(um_on_conn *cb)');
    this._um_register_disconnected =
      this._lib.func('void um_register_disconnected(um_on_conn *cb)');
    this._um_register_message = this._lib.func('void um_register_message(um_on_msg *cb)');
    this._um_register_audio = this._lib.func('void um_register_audio(um_on_audio *cb)');
    this._um_register_raw_frame = this._lib.func('void um_register_raw_frame(um_on_raw_frame *cb)');
    this._um_register_usb_build_probe =
      this._lib.func('void um_register_usb_build_probe(um_usb_build_probe *cb)');
    this._um_register_usb_validate_resp =
      this._lib.func('void um_register_usb_validate_resp(um_usb_validate_resp *cb)');
    this._um_register_ble_match_device =
      this._lib.func('void um_register_ble_match_device(um_ble_match_device *cb)');
    this._um_register_usb_build_probe_for =
      this._lib.func('void um_register_usb_build_probe_for(const char *rule_id, um_usb_build_probe_ex *cb)');
    this._um_register_usb_validate_resp_for =
      this._lib.func('void um_register_usb_validate_resp_for(const char *rule_id, um_usb_validate_resp_ex *cb)');
    this._um_register_ble_match_device_for =
      this._lib.func('void um_register_ble_match_device_for(const char *rule_id, um_ble_match_device_ex *cb)');
    this._um_get_device_count = this._lib.func('int um_get_device_count()');
    this._um_get_device_id = this._lib.func('const char *um_get_device_id(int index)');
    this._um_get_connection_mode =
      this._lib.func('int um_get_connection_mode(const char *device_id)');
    this._um_write_raw =
      this._lib.func('int um_write_raw(const char *device_id, const uint8_t *data, int len)');
    this._um_set_dpi = this._lib.func('int um_set_dpi(const char *device_id, int level)');
    this._um_meeting_create = this._lib.func('int um_meeting_create(const char *device_id)');
    this._um_meeting_destroy = this._lib.func('int um_meeting_destroy(const char *device_id)');
    this._um_meeting_pause = this._lib.func('int um_meeting_pause(const char *device_id)');
    this._um_meeting_resume = this._lib.func('int um_meeting_resume(const char *device_id)');

    /* 事件类回调（koffi 注册一次保存引用防 GC；运行期可反复换 JS 处理器）。
     * 蹦床透传 device_id（SN）：connected/disconnected 首参，message/audio 尾参。 */
    this._cbs = {
      conn: koffi.register((id, mode) => this.emit('connected', id, mode),
        koffi.pointer(ON_CONN_FN)),
      disconn: koffi.register((id, mode) => this.emit('disconnected', id, mode),
        koffi.pointer(ON_CONN_FN)),
      msg: koffi.register((id, json) => this.emit('message', json, id),
        koffi.pointer(ON_MSG_FN)),
      audio: koffi.register((id, pcm, len) => {
        // koffi 回调指针参数是不透明 External（非 Buffer 视图，subarray/Buffer.from
        // 均抛错）：同步解码为 number[] 再拷贝成 Buffer——回调返回后原指针即失效，
        // 必须在蹦床内完成拷贝（2026-08-20 修复 PCM 0 字节/电平条失效的根因）
        if (pcm && len > 0)
          this.emit('audio', Buffer.from(koffi.decode(pcm, 'uint8_t', len)), len, id);
      }, koffi.pointer(ON_AUDIO_FN)),
      rawFrame: koffi.register((id, data, len, conn) => {
        // 同上：External 解码拷贝（RAW 全帧 + FULL 对称透传）；device_id 作尾参透传
        if (data && len > 0)
          this.emit('rawFrame', Buffer.from(koffi.decode(data, 'uint8_t', len)), len, conn, id);
      }, koffi.pointer(ON_RAW_FRAME_FN)),
    };

    /* 握手/匹配/SN 提取类回调：C 侧只在 um_sdk_init 时快照注入一次，所以蹦床必须
     * 在 start() 前就注册好，JS 处理器通过下方 register* 方法随时替换。 */
    this._usbBuildProbeFn = null;
    this._usbValidateRespFn = null;
    this._bleMatchFn = null;
    this._snProbeFns = {};   // ruleId → 解析器（sn_probe 回调带 rule_id，按规则分发）
    this._usbBuildProbeFnsFor = {};    // ruleId → 生成器（For 变体，按规则分发）
    this._usbValidateRespFnsFor = {};  // ruleId → 校验器
    this._bleMatchFnsFor = {};         // ruleId → 匹配器
    this._probeCbs = {
      buildProbe: koffi.register((out, maxLen) => {
        const fn = this._usbBuildProbeFn;
        if (!fn) return 0; // 未设置 → SDK 用默认查询指令
        let data = null;
        try { data = fn(maxLen); } catch (e) {
          this.emit('log', 3, `usb_build_probe 回调异常: ${e.message}`);
          return 0;
        }
        if (!data || data.length === 0) return 0;
        const n = Math.min(data.length, maxLen);
        try {
          // out 是 koffi 的不透明 External（无 .buffer/.subarray）：经 koffi.array
          // 数组形态整块写出（2026-08-20 修复 RAW 自定义握手静默退化的根因）
          koffi.encode(out, koffi.array('uint8_t', n), Array.from(data.subarray(0, n)));
        } catch (e) {
          this.emit('log', 3, `usb_build_probe 写出失败: ${e.message}`);
          return 0;
        }
        return n;
      }, koffi.pointer(USB_BUILD_PROBE_FN)),
      validateResp: koffi.register((buf, len) => {
        const fn = this._usbValidateRespFn;
        if (!fn) return 0;
        try { return fn(Buffer.from(koffi.decode(buf, 'uint8_t', len)), len) ? 1 : 0; }
        catch (e) { this.emit('log', 3, `usb_validate_resp 回调异常: ${e.message}`); return 0; }
      }, koffi.pointer(USB_VALIDATE_RESP_FN)),
      bleMatch: koffi.register((name, address) => {
        const fn = this._bleMatchFn;
        if (!fn) return 0;
        try { return fn(name, address) ? 1 : 0; }
        catch (e) { this.emit('log', 3, `ble_match_device 回调异常: ${e.message}`); return 0; }
      }, koffi.pointer(BLE_MATCH_FN)),
      snProbe: koffi.register((ruleId, data, len, out, outCap) => {
        // RAW 规则的 SN 提取（识别窗口内逐帧喂入；rule_id 区分协议）
        const fn = this._snProbeFns[ruleId || ''];
        if (!fn) return 0;
        let sn = null;
        try { sn = fn(Buffer.from(koffi.decode(data, 'uint8_t', len)), len); }
        catch (e) { this.emit('log', 3, `device_sn_probe 回调异常: ${e.message}`); return 0; }
        if (!sn || !sn.length) return 0;
        const n = Math.min(sn.length, outCap - 1);
        if (n <= 0) return 0;
        try {
          // out 是不透明 External：整块写出含结尾 \0（与 buildProbe 的 out 写法同构）
          koffi.encode(out, koffi.array('int8_t', n + 1),
                       Array.from(Buffer.from(sn.substr(0, n) + '\0', 'latin1')));
        } catch (e) { this.emit('log', 3, `device_sn_probe 写出失败: ${e.message}`); return 0; }
        return 1;
      }, koffi.pointer(DEVICE_SN_PROBE_FN)),
    };
    /* For 变体蹦床（EX 签名首参 rule_id；写出/解码与全局版同构） */
    this._probeExCbs = {
      buildProbeFor: koffi.register((ruleId, out, maxLen) => {
        const fn = this._usbBuildProbeFnsFor[ruleId || ''];
        if (!fn) return 0; // 未设置 → SDK 用默认查询指令
        let data = null;
        try { data = fn(maxLen); } catch (e) {
          this.emit('log', 3, `usb_build_probe_for(${ruleId}) 回调异常: ${e.message}`);
          return 0;
        }
        if (!data || data.length === 0) return 0;
        const n = Math.min(data.length, maxLen);
        try {
          koffi.encode(out, koffi.array('uint8_t', n), Array.from(data.subarray(0, n)));
        } catch (e) {
          this.emit('log', 3, `usb_build_probe_for(${ruleId}) 写出失败: ${e.message}`);
          return 0;
        }
        return n;
      }, koffi.pointer(USB_BUILD_PROBE_EX_FN)),
      validateRespFor: koffi.register((ruleId, buf, len) => {
        const fn = this._usbValidateRespFnsFor[ruleId || ''];
        if (!fn) return 0;
        try { return fn(Buffer.from(koffi.decode(buf, 'uint8_t', len)), len) ? 1 : 0; }
        catch (e) { this.emit('log', 3, `usb_validate_resp_for(${ruleId}) 回调异常: ${e.message}`); return 0; }
      }, koffi.pointer(USB_VALIDATE_RESP_EX_FN)),
      bleMatchFor: koffi.register((ruleId, name, address) => {
        const fn = this._bleMatchFnsFor[ruleId || ''];
        if (!fn) return 0;
        try { return fn(name, address) ? 1 : 0; }
        catch (e) { this.emit('log', 3, `ble_match_device_for(${ruleId}) 回调异常: ${e.message}`); return 0; }
      }, koffi.pointer(BLE_MATCH_EX_FN)),
    };
    this._started = false;
  }

  version() { return this._um_version(); }
  isStarted() { return this._started; }

  /** 进程崩溃记录开关（默认开）。崩溃时在进程 cwd 写 umouse_crash-<时间戳>.log，
   * 保留最近 10 份，仅技术诊断信息（不含 token/SN）。可在任意时刻调用。 */
  enableCrashReport(enable) { this._um_enable_crash_report(enable ? 1 : 0); }

  /** 音频输出模式（init 后可随时切）：
   *  UM_AUDIO.PCM=解码后 16k/16bit/mono（默认）；UM_AUDIO.RAW=原始编码累积块
   *  （每 256B 一块，解码交给宿主的 'audio' 事件处理器）。返回 1=已设置。 */
  setAudioOutputMode(mode) { return this._um_set_audio_output_mode(mode); }

  /** 工作模式（必须 start() 前调用，init 时锁定）：
   *  UM_MODE.FULL=完整协议解析（默认，按键/音频/SN/DPI/会议全解析）；
   *  UM_MODE.RAW=仅识别，SDK 不做协议解析，原始帧走 'rawFrame' 事件，
   *  适用于硬件协议与默认不同的设备（配合 writeRaw 下发自定义协议）。
   *  返回 1=已设置，0=已启动后调用（不生效）。 */
  setWorkMode(mode) { return this._um_set_work_mode(mode); }

  /** 覆盖 2.4G USB 接收器识别标识（必须 start() 前调用）。
   *  cfg: { vid, pid, iface, reportId }——vid/pid/reportId 填 0 保留生产默认
   *  （0xABC9/0xCA89/0x0A）；iface 默认 1=生产默认数据接口号，注意它没有
   *  "0 保留默认"语义：接入新设备务必显式填写（新设备数据口多为 0 或 -1 不限）。
   *  返回 1=已采纳，0=未采纳（cfg 为空，或 SDK 已启动）。 */
  setUsbConfig(cfg) { return this.setUsbConfigFor(null, cfg); }

  /** 同 setUsbConfig，但注册到指定规则（v0.3.0 多设备：不同型号各一条规则；
   * 同型号多台共用一条规则）。ruleId=null/'' = 默认规则。 */
  setUsbConfigFor(ruleId, cfg) {
    if (!cfg) return 0;
    const ptr = koffi.alloc(UM_USB_CONFIG, 1);
    koffi.encode(ptr, UM_USB_CONFIG, {
      vid: cfg.vid | 0,
      pid: cfg.pid | 0,
      iface: cfg.iface == null ? 1 : (cfg.iface | 0),
      report_id: cfg.reportId | 0,
    });
    return this._um_set_usb_config(ruleId || null, ptr);
  }

  /** 覆盖蓝牙识别标识（必须 start() 前调用）。
   *  cfg: { name, macPrefix, service, characteristic }——null/undefined 保留
   *  生产默认（"uMouse" / "C0:88" / 默认 GATT UUID）。返回 1=已采纳。 */
  setBleConfig(cfg) {
    if (!cfg) return 0;
    const ptr = koffi.alloc(UM_BLE_CONFIG, 1);
    koffi.encode(ptr, UM_BLE_CONFIG, {
      name: cfg.name || null,
      mac_prefix: cfg.macPrefix || null,
      service: cfg.service || null,
      characteristic: cfg.characteristic || null,
    });
    return this._um_set_ble_config(null, ptr);
  }

  /** 同 setBleConfig，注册到指定规则。 */
  setBleConfigFor(ruleId, cfg) {
    if (!cfg) return 0;
    const ptr = koffi.alloc(UM_BLE_CONFIG, 1);
    koffi.encode(ptr, UM_BLE_CONFIG, {
      name: cfg.name || null,
      mac_prefix: cfg.macPrefix || null,
      service: cfg.service || null,
      characteristic: cfg.characteristic || null,
    });
    return this._um_set_ble_config(ruleId || null, ptr);
  }

  /** RAW 规则的 SN 提取回调（必须 start() 前调用；识别窗口内逐帧喂入，
   *  rule_id 区分协议）。fn(buf, len) 返回 SN 字符串（每台设备必须唯一，
   *  型号号勿返回），无识别返回 null。不注册则该规则 3s 后以临时身份上线。 */
  registerDeviceSnProbe(ruleId, fn) {
    const key = ruleId || '';
    if (fn) this._snProbeFns[key] = fn;
    else delete this._snProbeFns[key];
    this._um_register_device_sn_probe(key, fn ? this._probeCbs.snProbe : null);
  }

  /** 按规则设置工作模式（v0.3.0 多设备；默认规则默认 FULL，非默认规则默认 RAW；
   *  FULL 全局仅一条）。必须 start() 前调用。 */
  setWorkModeFor(ruleId, mode) { return this._um_set_work_mode_for(ruleId || null, mode); }

  /** 同型号多台上限（1~8，默认 4；越界取边界）。必须 start() 前调用。
   *  v0.4.0 起每台在线设备派生独立解析管线（按键/音频/SN/DPI/会议全解析，
   *  无"解析台/溢出台"之分）；达到上限后新发现的设备不再派生会话（静默
   *  不上线）。语音音频源默认先到先得锁存（setAudioSource 注释）；会议全局
   *  独占（越权指令拦截 → meetingBusy）。返回 1=已设置，0=已启动。 */
  setDeviceLimit(ruleId, maxDevices) { return this._um_set_device_limit(ruleId || null, maxDevices); }

  /** 追加一条 VID/PID 匹配项（同族多型号：一个规则匹配多个 VID/PID）。
   *  m: { vid, pid, iface, reportId }——vid/pid 必填（无"0=默认"语义），
   *  iface/reportId 按字面生效。必须 start 前调用。返回 1=已追加。 */
  addUsbMatch(ruleId, m) {
    if (!m || !m.vid || !m.pid) return 0;
    const ptr = koffi.alloc(UM_USB_MATCH, 1);
    koffi.encode(ptr, UM_USB_MATCH, {
      vid: m.vid | 0,
      pid: m.pid | 0,
      iface: m.iface == null ? 1 : (m.iface | 0),
      report_id: m.reportId | 0,
    });
    return this._um_usb_add_match(ruleId || null, ptr);
  }

  /** 通道偏好（start() 后运行时可切，切换会断开当前通道重新探测）：
   *  UM_CHAN.AUTO=USB 优先静默转 BLE（默认）；USB=仅 2.4G 接收器；
   *  BLE=仅蓝牙（接收器在位导致 USB 假在线时用它）。返回 1=已设置。 */
  setChannelPref(pref) { return this._um_set_channel_pref(pref); }

  /** 通道偏好（按设备，v0.3.0）：作用于指定 device_id 的在线设备。 */
  setChannelPrefFor(deviceId, pref) { return this._um_set_channel_pref_for(deviceId || null, pref); }

  /** 语音音频源（v0.3.0 多设备，任意时刻可设）：仅该设备的音频经 'audio'
   *  事件上抛，其它设备在 SDK 层过滤——语音识别会话同一时刻只应有一个音频源。
   *  deviceId=null/'' 回到默认策略（v0.4.1 起为"先到先得"）：首个出音频的
   *  设备占用本源直到其单次采集结束（语音键抬起收尾/设备离线），期间其它
   *  设备静音；下一次采集重新先到先得——注意 null 不是"全部设备都出音频"。
   *  不校验在线状态，设备上线后自动适用。返回 1=已设置。 */
  setAudioSource(deviceId) { return this._um_set_audio_source(deviceId || null); }
  /** 查询当前音频源（''=默认先到先得策略）。返回值在下次 setAudioSource 前有效。 */
  audioSource() { return this._um_get_audio_source() || ''; }

  /** USB 握手查询指令生成（仅 RAW 模式 + USB 通道生效；必须 start() 前调用，
   *  init 时快照注入）。fn(maxLen) 返回 Buffer（≤maxLen 字节，首字节通常为
   *  report_id），返回 null/空用 SDK 默认指令 {report_id,0x03,0xA0,0x00}。 */
  registerUsbBuildProbe(fn) {
    this._usbBuildProbeFn = fn || null;
    this._um_register_usb_build_probe(fn ? this._probeCbs.buildProbe : null);
  }

  /** USB 握手回应帧校验（仅 RAW 模式 + USB 通道；必须 start() 前调用）。
   *  fn(buf:Buffer, len) 返回 true=有效回应（设备在线）。不注册用默认校验：
   *  buffer[0]==report_id && buffer[1]>0x05 && buffer[2]==0x99 && buffer[5]==0x00。 */
  registerUsbValidateResp(fn) {
    this._usbValidateRespFn = fn || null;
    this._um_register_usb_validate_resp(fn ? this._probeCbs.validateResp : null);
  }

  /** BLE 目标设备识别（仅 RAW 模式 + BLE 通道；必须 start() 前调用）。
   *  fn(name, address) 返回 true=接管。不注册用默认匹配（名称精确/MAC 前缀）。 */
  registerBleMatchDevice(fn) {
    this._bleMatchFn = fn || null;
    this._um_register_ble_match_device(fn ? this._probeCbs.bleMatch : null);
  }

  /** 同 registerUsbBuildProbe，但绑定到指定规则（多规则接入不同型号；
   *  rule_id 须与 setUsbConfigFor/addUsbMatch 注册的规则一致）。必须 start() 前调用。 */
  registerUsbBuildProbeFor(ruleId, fn) {
    const key = ruleId || '';
    if (fn) this._usbBuildProbeFnsFor[key] = fn;
    else delete this._usbBuildProbeFnsFor[key];
    this._um_register_usb_build_probe_for(key, fn ? this._probeExCbs.buildProbeFor : null);
  }

  /** 同 registerUsbValidateResp，但绑定到指定规则。必须 start() 前调用。 */
  registerUsbValidateRespFor(ruleId, fn) {
    const key = ruleId || '';
    if (fn) this._usbValidateRespFnsFor[key] = fn;
    else delete this._usbValidateRespFnsFor[key];
    this._um_register_usb_validate_resp_for(key, fn ? this._probeExCbs.validateRespFor : null);
  }

  /** 同 registerBleMatchDevice，但绑定到指定规则。必须 start() 前调用。 */
  registerBleMatchDeviceFor(ruleId, fn) {
    const key = ruleId || '';
    if (fn) this._bleMatchFnsFor[key] = fn;
    else delete this._bleMatchFnsFor[key];
    this._um_register_ble_match_device_for(key, fn ? this._probeExCbs.bleMatchFor : null);
  }

  /** 注册回调 + 启动 SDK（debug=1 开内部日志，cpp_modules.log 落在进程 cwd）。
   *  setWorkMode/setUsbConfig/setBleConfig 与三个 registerUsb、registerBleMatch
   *  必须在本调用之前完成（init 时锁定/快照）。 */
  start(debug = 1) {
    if (this._started) return;
    this._um_register_connected(this._cbs.conn);
    this._um_register_disconnected(this._cbs.disconn);
    this._um_register_message(this._cbs.msg);
    this._um_register_audio(this._cbs.audio);
    this._um_register_raw_frame(this._cbs.rawFrame);
    this._um_init(debug);
    this._started = true;
  }

  stop() {
    if (!this._started) return;
    this._um_close();
    this._started = false;
  }

  /** 摘除全部 C 侧回调（退出序列第一步）。
   * koffi 跨线程投递是"库线程阻塞等 JS 执行"：若退出瞬间有在途投递，而主线程
   * 又阻塞在 um_sdk_close 的 join 上即互锁（2026-08-18 实测）。正确顺序：
   * 先摘回调（库线程不再进入 JS）→ 让事件循环消化在途投递 → 再 stop()。 */
  unregisterCallbacks() {
    if (!this._started) return;
    this._um_register_connected(null);
    this._um_register_disconnected(null);
    this._um_register_message(null);
    this._um_register_audio(null);
    this._um_register_raw_frame(null);
  }

  deviceCount() { return this._um_get_device_count(); }
  deviceId(index) { return this._um_get_device_id(index) || ''; }
  connectionMode(deviceId) { return this._um_get_connection_mode(deviceId || null); }

  /** 枚举当前在线设备（v0.3.0 多设备）：[{ id, mode }]，mode 为 'USB'/'BLE'。
   * id 即回调携带的 device_id（SN 或临时身份）。 */
  deviceList() {
    const out = [];
    const n = this._um_get_device_count();
    for (let i = 0; i < n; ++i) {
      const id = this._um_get_device_id(i);
      if (!id) break; // 竞态：列表在枚举中途变化，下一轮轮询会纠正
      const m = this._um_get_connection_mode(id);
      out.push({ id, mode: m === 1 ? 'BLE' : m === 0 ? 'USB' : '?' });
    }
    return out;
  }

  /** 向指定设备的活动通道写原始字节（FULL/RAW 模式均可用；RAW 模式下发自定义协议）。
   * deviceId 可选（多台在线必须指定；null=唯一在线设备）。
   * 注意：USB-HID 首字节通常需为 report_id（默认 0x0A），由调用方组装。
   * 返回 1=已写入，0=失败（未连接/参数空）。 */
  writeRaw(buf, deviceId) {
    if (!buf || !buf.length) return 0;
    return this._um_write_raw(deviceId || null, buf, buf.length);
  }

  /** 设置 DPI 档位。deviceId 可选（多台在线必须指定）。返回 1=已写入通道，0=失败。
   * ⚠️ level 是固件相关的档位字节（协议 03 22 <level>），不是 1..N 索引、
   * 也不是 DPI 数值：主流固件映射 {800→21, 1200→32, 1600→42, 2400→63,
   * 4000→4, 6000→5}，其它固件族编码不同（如 0 基索引）。档位↔字节映射
   * 由宿主按渠道/固件类型自建，SDK 只透传下发，表外字节未定义。
   * 固件对软件设置【不回执】（2026-09-11 实测 10 次下发零 dpiChanged），
   * 返回 1 仅代表写入通道成功，生效与否看光标速度。dpiChanged 事件与
   * 软件设置无关：只在硬件 DPI 键切档、连接建立与模式切换时广播。 */
  setDpi(level, deviceId) { return this._um_set_dpi(deviceId || null, level); }

  /** 会议模式四命令（结果经 message 事件 meetingCreated/meetingDestroyed 上报；
   * 会议期间其它设备的会议指令被 SDK 拦截，见文件头【会议独占】）。
   * deviceId 可选（多台在线必须指定）。返回 1=已下发，0=失败/被拦截。 */
  meetingCreate(deviceId) { return this._um_meeting_create(deviceId || null); }
  meetingDestroy(deviceId) { return this._um_meeting_destroy(deviceId || null); }
  meetingPause(deviceId) { return this._um_meeting_pause(deviceId || null); }
  meetingResume(deviceId) { return this._um_meeting_resume(deviceId || null); }
}

module.exports = { UMouseSdk, UM_CONN, UM_AUDIO, UM_MODE, UM_CHAN };
