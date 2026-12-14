// Run the checked-out Edge entry point on an ephemeral loopback port.
import {pathToFileURL} from "node:url";

const serve=Deno.serve;
Deno.serve=handler=>serve({
  hostname:"127.0.0.1",port:0,
  onListen:({port})=>console.log("EDGE_PORT="+port),
},handler);

await import(pathToFileURL(Deno.args[0]).href);
