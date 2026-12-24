import argparse
import ipaddress
import socket
import threading
import webbrowser
from pathlib import Path

from .app import create_app


def addresses():
    """같은 공유기에 물린 기기에서 보이는 이 PC의 주소들. 흔한 192.168 대역을 앞에 둔다."""
    try:
        ips = {a[4][0] for a in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET)}
    except OSError:
        return []
    ips = [i for i in ips if ipaddress.ip_address(i).is_private and not i.startswith(("127.", "169.254."))]
    return sorted(ips, key=lambda i: (not i.startswith("192.168."), i))


def main():
    p = argparse.ArgumentParser(description="내 손글씨 폰트 만들기")
    p.add_argument("--port", type=int, default=5177)
    p.add_argument("--data", default=str(Path(__file__).parent.parent / "data"))
    p.add_argument("--no-browser", action="store_true")
    p.add_argument("--only-here", action="store_true", help="다른 기기의 접속을 막는다")
    a = p.parse_args()
    lan = [] if a.only_here else addresses()
    url = f"http://127.0.0.1:{a.port}"
    print("주소:", url, "(끝내려면 이 창을 닫으세요)")
    if not a.no_browser:
        threading.Timer(1.2, webbrowser.open, [url]).start()
    create_app(a.data, lan, a.port).run("0.0.0.0" if lan else "127.0.0.1", a.port, threaded=True)


if __name__ == "__main__":      # 분해 작업용 하위 프로세스가 서버를 또 띄우지 않게
    main()
