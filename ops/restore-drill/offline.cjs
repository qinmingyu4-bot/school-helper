'use strict';
process.umask(0o077);
const block=()=>{throw Error("offline-only")};
for(const [name,keys] of Object.entries({net:['connect','createConnection'],http:['get','request'],https:['get','request'],http2:['connect'],tls:['connect'],dgram:['createSocket'],dns:['lookup','resolve'],child_process:['exec','execFile','execSync','execFileSync','spawn','spawnSync','fork']})){
 const lib=require('node:'+name); for(const k of keys) lib[k]=block;
}
require('node:net').Socket.prototype.connect=block;
require('node:net').Server.prototype.listen=block;
global.fetch=block; global.WebSocket=block;
