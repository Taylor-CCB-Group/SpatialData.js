"""Run a command and kill its process group if memory, swap or disk crosses a limit (macOS).

    python watchdog.py --log run.log --max-rss-gb 20 --max-swap-growth-gb 6 --min-free-gb /:8 /Volumes/X:30 -- cmd ...
"""

from __future__ import annotations

import argparse
import os
import re
import shutil
import signal
import subprocess
import sys
import time


def swap_used_gb() -> float:
    out = subprocess.run(["sysctl", "-n", "vm.swapusage"], capture_output=True, text=True).stdout
    m = re.search(r"used = ([\d.]+)M", out)
    return float(m.group(1)) / 1024 if m else 0.0


def group_rss_gb(pgid: int) -> float:
    out = subprocess.run(["ps", "-A", "-o", "pgid=,rss="], capture_output=True, text=True).stdout
    total = 0
    for line in out.splitlines():
        parts = line.split()
        if len(parts) == 2 and int(parts[0]) == pgid:
            total += int(parts[1])
    return total / 1024 / 1024


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--log", required=True)
    ap.add_argument("--max-rss-gb", type=float, default=20)
    ap.add_argument("--max-swap-growth-gb", type=float, default=6)
    ap.add_argument("--min-free-gb", nargs="*", default=[])
    ap.add_argument("--interval", type=float, default=10)
    ap.add_argument("cmd", nargs=argparse.REMAINDER)
    args = ap.parse_args()
    cmd = args.cmd[1:] if args.cmd and args.cmd[0] == "--" else args.cmd
    disks = [(p, float(g)) for p, g in (d.rsplit(":", 1) for d in args.min_free_gb)]
    swap0 = swap_used_gb()
    with open(args.log, "a") as log:
        log.write(f"# {time.ctime()} {' '.join(cmd)}\n")
        log.flush()
        proc = subprocess.Popen(cmd, stdout=log, stderr=subprocess.STDOUT, start_new_session=True)
        pgid = proc.pid
        peak = 0.0
        reason = None
        while proc.poll() is None:
            time.sleep(args.interval)
            rss = group_rss_gb(pgid)
            peak = max(peak, rss)
            swap = swap_used_gb() - swap0
            if rss > args.max_rss_gb:
                reason = f"rss {rss:.1f} GB > {args.max_rss_gb}"
            elif swap > args.max_swap_growth_gb:
                reason = f"swap grew {swap:.1f} GB > {args.max_swap_growth_gb}"
            for path, gb in disks:
                free = shutil.disk_usage(path).free / 2**30
                if free < gb:
                    reason = f"{path} free {free:.1f} GB < {gb}"
            if reason:
                os.killpg(pgid, signal.SIGTERM)
                time.sleep(5)
                if proc.poll() is None:
                    os.killpg(pgid, signal.SIGKILL)
                break
        code = proc.wait()
        log.write(f"# watchdog: exit {code}, peak rss {peak:.1f} GB, killed: {reason}\n")
    print(f"exit {code}, peak rss {peak:.1f} GB, killed: {reason}")
    return 1 if reason else code


if __name__ == "__main__":
    sys.exit(main())
