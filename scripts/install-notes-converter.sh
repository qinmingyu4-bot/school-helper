#!/usr/bin/env bash
# Provision the socket only on the host selected for this release.
set -euo pipefail
channel="${1:?channel}"
account="${2:?service user}"
[[ "$channel" == beta || "$channel" == main ]]
id "$account" >/dev/null
here="$(cd "$(dirname "$0")" && pwd)"
name="studybridge-notes-$channel"
if ! dpkg-query -W -f='${Status}\n' libreoffice-writer libreoffice-impress fonts-noto-cjk 2>/dev/null | awk '$0=="install ok installed"{n++} END{exit n!=3}'; then
  sudo -n apt-get update -qq
  sudo -n env DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends libreoffice-writer libreoffice-impress fonts-noto-cjk
fi
sudo -n install -d -m755 "/var/lib/$name/root" "/usr/local/lib/$name"
sudo -n install -m644 "$here/notes-office-worker.py" "/usr/local/lib/$name/worker.py"
sudo -n tee "/etc/systemd/system/$name.socket" >/dev/null <<EOF
[Unit]
Description=StudyBridge $channel Office import socket
[Socket]
ListenStream=/run/$name.sock
Accept=yes
SocketUser=$account
SocketMode=0600
MaxConnections=2
[Install]
WantedBy=sockets.target
EOF
sudo -n tee "/etc/systemd/system/$name@.service" >/dev/null <<EOF
[Unit]
Description=StudyBridge isolated Office conversion
[Service]
ExecStart=/usr/bin/python3 /usr/local/lib/$name/worker.py
StandardInput=socket
StandardOutput=socket
StandardError=journal
DynamicUser=yes
RootDirectory=/var/lib/$name/root
MountAPIVFS=yes
BindReadOnlyPaths=/usr /lib -/lib64 /etc/fonts -/etc/alternatives -/etc/papersize -/etc/libreoffice -/var/lib/libreoffice -/etc/ld.so.cache -/var/cache/fontconfig
BindReadOnlyPaths=-/bin
TemporaryFileSystem=/tmp:rw,nosuid,nodev,size=384M,mode=1777
PrivateNetwork=yes
PrivateDevices=yes
ProtectSystem=strict
ReadWritePaths=/tmp
ProtectKernelTunables=yes
ProtectControlGroups=yes
NoNewPrivileges=yes
CapabilityBoundingSet=
RestrictSUIDSGID=yes
RestrictAddressFamilies=AF_UNIX
MemoryMax=768M
TasksMax=64
LimitFSIZE=128M
RuntimeMaxSec=85
KillMode=control-group
EOF
sudo -n systemctl daemon-reload
sudo -n systemctl enable --now "$name.socket"
