/**
 * 实时画面播放器 —— 主文档内的 <campus-video> 自定义元素。
 *
 * 为什么不用 iframe：
 * 原先每一路实时都是一个指向 go2rtc `stream.html` 的 iframe，等于每路都背一个完整
 * 的 document + JS runtime + web component 注册。更要命的是 Chrome 的站点隔离按
 * `scheme://eTLD+1` 算，对 IP 字面量不看端口，`127.0.0.1:1984` 与 `127.0.0.1:8092`
 * 属同一 site —— 9 路解码器和 Three.js 的 WebGL 场景全挤在同一个渲染进程里，
 * 撑爆即整页闪退。改成主文档内的 <video>，9 份 document 直接归零。
 *
 * 基类 VideoRTC 取自 go2rtc 自带的 video-rtc.js（已 vendor 到 research/_vendor/），
 * 协议部分原样复用，不自己重写 WebRTC/MSE 协商。
 *
 * 两个页面共用这一份，不要各自复制：
 *   - 园区 3D 看板 /research/campus-layered-overview/prototype-ui/ (app.js import)
 *   - 旧楼层 viewer /viewer.html (wall.jsx，用 <script type="module"> 引)
 * 因此这里一律用绝对路径引 vendor，两边解析结果一致。
 * 走 /monitor-assets/ 前缀访问（和 playback_sdk.js 同一个约定）。
 */
import { VideoRTC } from "/research/_vendor/video-rtc.js";

export class CampusVideo extends VideoRTC {
  constructor() {
    super();
    // 与原 iframe 的 `mode=webrtc,mse` 保持一致：不退化到 hls/mjpeg，
    // 那两条路要么延迟高，要么在 9 宫格下 CPU 解码直接把主线程拖死。
    this.mode = "webrtc,mse";
    // 取流侧是 `ffmpeg:<rtsp>#video=copy`，本来就没有音轨；
    // 声明成纯视频可以少协商一条 m-line，也免得宇视的无效音频占位来捣乱。
    this.media = "video";
    // background=false 时基类会挂 visibilitychange：标签页切走自动断流。
    this.background = false;
    // 只要有一丝可见就连、完全移出视口就断（看板收纳、滚动出屏都算）。
    this.visibilityThreshold = 0.01;
    // 多久没有任何画面进展就判定僵死、踢一脚重连。见 checkHealth()。
    // 给到 20s 是因为宇视那边建流本身要 11~19s，太短会把"还在等平台"误杀。
    this.STALL_TIMEOUT = 20000;
    this.HEALTH_INTERVAL = 5000;
  }

  oninit() {
    // ★ 先让基类跳过它自己那套可见性注册（临时把 background 抬成 true）。
    // 基类的 oninit 会 document.addEventListener('visibilitychange', …)，闭包里抓着
    // 播放器实例，却从来不摘除。document 是 GC 根，于是每个建过的播放器都被永久钉住，
    // 连带钉住它 MSE 通道里 new Uint8Array(2MB) 的缓冲 —— 9 路每重挂一轮就有
    // 18MB 再也回不来，反复切分屏/收纳就是一路棘轮涨到崩。
    // 套 iframe 时看不出来，是因为拆 iframe 等于销毁整个 document 连监听一起埋了；
    // 现在所有播放器共用主文档，必须自己注册、自己摘。
    const wantVisibilityControl = !this.background;
    this.background = true;
    super.oninit();
    this.background = !wantVisibilityControl;

    // 九宫格里不需要每格一套原生控件，也不该有声音。
    this.video.controls = false;
    this.video.muted = true;
    this.video.playsInline = true;
    this.video.style.objectFit = "contain";
    this.video.style.background = "#000";

    if (!wantVisibilityControl) return;

    // 标签页切走就断流（回来自动重连）。
    this.onVisibility = () => {
      if (document.hidden) this.disconnectedCallback();
      else if (this.isConnected) this.connectedCallback();
    };
    document.addEventListener("visibilitychange", this.onVisibility);

    // 完全移出视口就断流：看板收纳、滚动出屏的那几路不该还在解码。
    if ("IntersectionObserver" in window && this.visibilityThreshold) {
      this.observer = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (!entry.isIntersecting) this.disconnectedCallback();
            else if (this.isConnected) this.connectedCallback();
          });
        },
        { threshold: this.visibilityThreshold },
      );
      this.observer.observe(this);
    }

    // 僵死看门狗，见 checkHealth()。
    this.markProgress();
    this.video.addEventListener("timeupdate", () => this.markProgress());
    this.video.addEventListener("loadeddata", () => this.markProgress());
    this.healthTimer = setInterval(() => this.checkHealth(), this.HEALTH_INTERVAL);
  }

  markProgress() {
    this.lastProgressAt = Date.now();
    if (this.stalled) {
      this.stalled = false;
      // 页面据此把"正在重试"的提示撤掉
      this.dispatchEvent(new CustomEvent("liveok", { bubbles: true }));
    }
  }

  /**
   * 基类只在 **WebSocket 关闭** 时才安排重连（RECONNECT_TIMEOUT）。有两种僵死它盖不住，
   * 实测都会出现（尤其 go2rtc 重启后 9 路同时抢着重连时）：
   *
   *  1. ws 开着、pc 卡在 CONNECTING 一直上不去 —— 没有任何超时，会永远停在黑屏；
   *  2. 出过画之后画面停住，但 ws/pc 都还"正常"。
   *
   * 两种都表现为"很久没有任何画面进展"，所以统一按这个判据踢一脚。
   */
  checkHealth() {
    if (!this.isConnected || !this.wsURL) return;
    if (document.hidden) return;               // 标签页在后台，本来就该停
    if (this.disconnectTID) return;            // 正在按可见性主动断，不要抢
    // 两个都 CLOSED = 已经被主动拆掉（收纳/离屏），不是僵死
    if (this.wsState === WebSocket.CLOSED && this.pcState === WebSocket.CLOSED) return;
    if (Date.now() - this.lastProgressAt < this.STALL_TIMEOUT) return;
    this.restart();
  }

  /** 就地重连：拆掉当前 ws/pc，用同一个 wsURL 重新协商。 */
  restart() {
    const url = this.wsURL;
    if (!this.stalled) {
      this.stalled = true;
      // 以前套 iframe 时 go2rtc 的 stream.html 自带 loading/error 字样，出不来画面
      // 至少能看出它在干嘛。现在画面是我们自己的 <video>，得由页面来说这句话，
      // 否则取不到流的格子只是一直黑着，看不出是卡了还是这个点位本来就没信号。
      this.dispatchEvent(new CustomEvent("livestall", { bubbles: true }));
    }
    if (this.reconnectTID) {
      clearTimeout(this.reconnectTID);
      this.reconnectTID = 0;
    }
    this.ondisconnect();
    this.onmessage = null;
    this.wsURL = url;          // ondisconnect 不动 wsURL，这里只是防御性写回
    // 只重置计时，不能走 markProgress()：那个是"真的出画了"的信号，
    // 在这里调等于自己把刚发出去的 livestall 立刻用 liveok 抵消掉，
    // 提示会一闪而过，取不到流的格子看着还是一直黑着。
    this.lastProgressAt = Date.now();
    this.onconnect();
  }

  /**
   * 立即拆干净，不走基类 disconnectedCallback 里 5 秒的 DISCONNECT_TIMEOUT。
   *
   * 拆格子/切分屏/切实时回放都会走到这里，节奏可以很快；等 5 秒意味着新播放器
   * 已经建好、旧的 PeerConnection 还占着解码器和内存，反复切换就会一级一级往上棘轮。
   */
  teardown() {
    if (this.disconnectTID) {
      clearTimeout(this.disconnectTID);
      this.disconnectTID = 0;
    }
    if (this.reconnectTID) {
      clearTimeout(this.reconnectTID);
      this.reconnectTID = 0;
    }
    if (this.healthTimer) {
      clearInterval(this.healthTimer);
      this.healthTimer = 0;
    }
    // 摘掉挂在 document / IntersectionObserver 上的引用，否则这个实例永远不会被回收。
    if (this.onVisibility) {
      document.removeEventListener("visibilitychange", this.onVisibility);
      this.onVisibility = null;
    }
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }

    if (!this.video) {
      // 还没 oninit（元素建了但没进 DOM），只可能有一条已经开起来的 ws。
      this.wsState = WebSocket.CLOSED;
      if (this.ws) {
        this.ws.close();
        this.ws = null;
      }
      return;
    }
    // 基类的 ondisconnect 会 close ws、stop sender track、close pc、
    // 清 video.src / srcObject —— 正是我们要的显式释放。
    this.ondisconnect();
    // onmessage 里的 'mse' 处理函数闭包抓着那块 2MB 缓冲和 MediaSource/SourceBuffer，
    // 基类不清；这个实例不会再复用，直接丢掉。
    this.onmessage = null;
  }
}

customElements.define("campus-video", CampusVideo);

/** 把某个挂载面里的实时播放器全部拆干净。移除 DOM 之前必须先调它。 */
export function disposeLivePlayers(surface) {
  if (!surface) return;
  surface.querySelectorAll("campus-video").forEach((node) => {
    if (typeof node.teardown === "function") node.teardown();
  });
}

// 旧 viewer 的 wall.jsx 走 Babel/UMD，不是 ES module，只能从全局拿。
// 园区页仍然按 import 用，两边是同一份实现。
window.LiveVideo = { CampusVideo, disposeLivePlayers };
