/** Offline diagnostic proposal only: not connected to an old controller, root or executable entry. */
export const TAG_PREFLIGHT_STAGES=['root','child-directory','fixture-file','plan-files','runtime','space'] as const;
export type TagPreflightStage=typeof TAG_PREFLIGHT_STAGES[number];
export type TagPreflightChecks=Record<TagPreflightStage,(signal:AbortSignal)=>Promise<boolean>>;
export type TagPreflightReason='check-failed'|'inspection-error'|'cancelled';
export type TagPreflightResult={ok:true}|{ok:false;stage:TagPreflightStage;reason:TagPreflightReason};
/** Finite labels only; no raw errors/paths. This is not I/O-closure or lease-release proof; checks must cooperate with the caller's deadline. */
export async function classifyTagPreflight(checks:TagPreflightChecks,signal:AbortSignal):Promise<TagPreflightResult>{
  for(const stage of TAG_PREFLIGHT_STAGES){
    if(signal.aborted)return {ok:false,stage,reason:'cancelled'};
    try{
      const passed=await checks[stage](signal);
      if(signal.aborted)return {ok:false,stage,reason:'cancelled'};
      if(passed!==true)return {ok:false,stage,reason:'check-failed'};
    }catch{return {ok:false,stage,reason:signal.aborted?'cancelled':'inspection-error'};}
  }
  return {ok:true};
}
