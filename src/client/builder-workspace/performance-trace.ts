export const traceEnabled = () => import.meta.env.DEV && typeof location !== 'undefined' &&
  ['localhost','127.0.0.1'].includes(location.hostname) && new URLSearchParams(location.search).has('r2Trace');

interface TraceRecord {
  phase:string; time:number; duration?:number; id?:string; timing?:string;
  selection?:number; visibility?:DocumentVisibilityState; status?:number; bytes?:number; requestBytes?:number;
}
const records: TraceRecord[] = [];
export function traceBuilder(phase: string, details: Omit<TraceRecord,'phase'|'time'> = {}) {
  if (!traceEnabled()) return;
  if (records.length>=1500) records.shift();
  records.push({phase,time:performance.now(),...details});
  let output = document.querySelector<HTMLOutputElement>('#uip-r2-trace');
  if (!output) { output=document.createElement('output'); output.id='uip-r2-trace'; output.hidden=true; document.body.append(output); }
  output.value=JSON.stringify(records);
}
export function tracePaint(phase: string, selection?: number) {
  if (!traceEnabled()) return;
  requestAnimationFrame(()=>requestAnimationFrame(()=>traceBuilder(phase, {selection, visibility:document.visibilityState})));
}
export function traceWorkspaceResponse(action:string, start:number, response:Response, size:number, requestSize:number) {
  traceBuilder('request:'+ (action || '/directory'), {duration:performance.now()-start,
    id:response.headers.get('x-uip-request-id')??undefined,timing:response.headers.get('server-timing')??undefined,
    status:response.status,bytes:size,requestBytes:requestSize});
}
