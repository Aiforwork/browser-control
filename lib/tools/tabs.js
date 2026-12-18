// Tab tool slice (P2b).
export function registerTabsList({ TOOLS, q }) {
TOOLS.set("tabs_list",async()=>{const tabs=await chrome.tabs.query({});const id=await q();const lines=tabs.map((t)=>{const marks=[];if(t.active)marks.push("active");if(t.pinned)marks.push("pinned");if(t.audible)marks.push("audible");return`  tabId=${t.id}${marks.length?` [${marks.join(",")}]`:""} ${t.title||""} ${t.url}`;});return{text:`Tabs (${tabs.length}) ${id.label} [${id.instanceId}]:\n${lines.join("\n")}`,data:{browserId:id.instanceId,label:id.label,tabs:tabs.map((t)=>({id:t.id,title:t.title,url:t.url,active:t.active,pinned:t.pinned,windowId:t.windowId}))}};})
}
export function registerTabsActivate({ TOOLS, o, O, bool, _b, focusAllowed = (a, c = _b?.()) => c?.preventFocusSteal !== true || Boolean(a?.focusWindow === true || a?.bringToFront === true) }) {
TOOLS.set("tabs_activate",async(args)=>{/* focus-optin: explicit tabs_activate tool; window focus gated by preventFocusSteal */
  const id=await o(args);
  const before=await O(id);
  let tabUpdateFailed=false,windowUpdateFailed=false,ownerReadFailed=false;
  try{await chrome.tabs.update(id,{active:true});}catch{tabUpdateFailed=true;}
  let afterTab=null;
  try{afterTab=await chrome.tabs.get(id);}catch{}
  const config=_b?.()??{};
  const wantsWindowFocus=args?.focusWindow!==false;
  const focusPermitted=focusAllowed({focusWindow:bool(args?.focusWindow,false)},config);
  const focusRequested=wantsWindowFocus&&focusPermitted;
  let focusedWindowId=null;
  // Resolve the owner again after activating the tab. The original window can
  // become stale while Chrome processes tabs.update (for example, after a move).
  if(focusRequested&&!tabUpdateFailed&&afterTab&&afterTab.active!==false&&Number.isInteger(afterTab.windowId)){
    focusedWindowId=afterTab.windowId;
    let current=null;
    try{current=await chrome.tabs.get(id);}catch{ownerReadFailed=true;}
    if(current?.active!==false&&current?.windowId===focusedWindowId){try{await chrome.windows.update(focusedWindowId,{focused:true});}catch{windowUpdateFailed=true;}}
  }
  let observedTab=afterTab;
  try{observedTab=await chrome.tabs.get(id);}catch{observedTab=null;}
  const observedWindowId=Number.isInteger(observedTab?.windowId)?observedTab.windowId:null;
  let observedWindow=null;
  if(observedWindowId!==null&&chrome.windows?.get){try{observedWindow=await chrome.windows.get(observedWindowId);}catch{}}
  const tabActive=typeof observedTab?.active==="boolean"?observedTab.active:null;
  const windowFocused=typeof observedWindow?.focused==="boolean"?observedWindow.focused:null;
  const status=tabActive===null?"unknown":tabActive&&(!focusRequested||windowFocused===true)?"verified":"partial";
  const focusOutcome=!wantsWindowFocus?"not_requested":!focusPermitted?"blocked_by_policy":tabUpdateFailed?"tab_update_failed":ownerReadFailed?"owner_read_failed":focusedWindowId!==null&&focusedWindowId!==observedWindowId?"target_moved":windowFocused===true?"verified":windowUpdateFailed?"update_failed":windowFocused===false?"not_observed":"unknown";
  const text=status==="verified"?`Active ${id} (verified)`:status==="partial"?`Tab ${id} activation partially observed`:`Tab ${id} activation outcome unknown`;
  return{text,data:{tabId:id,windowId:before.windowId??null,status,focusOutcome,requested:{tabActive:true,windowFocused:focusRequested},observed:{tabActive,windowId:observedWindowId,windowFocused},...(tabUpdateFailed?{tabUpdateFailed:true}:{}),...(ownerReadFailed?{ownerReadFailed:true}:{}),...(windowUpdateFailed?{windowUpdateFailed:true}:{}),...(focusedWindowId!==null&&focusedWindowId!==observedWindowId?{windowMoved:true}:{}),}};
})
}
export function registerTabsClose({ TOOLS, o, M, te, E, store, leases, _N, guard }) {
TOOLS.set("tabs_close",async(args)=>{
  const id=await o(args);
  const g=guard?.();
  // Crawl close: durable reservation first, bounded removal await, quarantine on
  // any non-absence outcome. Guards, child members and paused children stay
  // installed until a positive absence observation; no detach ever runs first.
  if(args.expectedGen){
    const rec=leases.record?.(id);
    // Owner is already enforced by o(); intent and generation are checked here,
    // before any reservation or irreversible command.
    if(!rec||rec.gen!==args.expectedGen||rec.mark!=="ephemeral")throw te(E.TAB_LEASED,`Tab ${id} is not a crawl-owned lease.`,{details:{tabId:id,reason:"lease_required"}});
    const r=await leases.reserveDurable(id,args.expectedGen,"close",args?.__clientId);
    let pending;
    try{pending=chrome.tabs.remove(id);await(M.withTimeout?M.withTimeout(pending,5000,"tabs.remove",null):pending);}
    catch(e){await leases.finishReservation(r.token,"quarantined");throw te(E.TIMEOUT,`Timeout dong tab ${id}`,{details:{tabId:id,reason:"quarantined"},});}
    // The ACK is not absence. Confirm with one bounded trusted probe (or the
    // onRemoved tombstone) BEFORE dropping the guard, lease, snapshot or CDP
    // state. Present/unknown stays quarantined with everything installed.
    const done=await leases.confirmClose(id,r);
    if(done.status!=="closed")throw te(E.TIMEOUT,`Tab ${id} chua duoc xac nhan dong.`,{details:{tabId:id,reason:"quarantined"},});
    M.disposeTab?.(id);store.forgetTab(id);
    return{text:`Closed ${id}`,data:{tabId:id,status:"closed",closeId:done.closeId??null},};
  }
  if(g?.isActive(id))throw te(E.TAB_LEASED,`Tab ${id} has an active guard.`,{details:{tabId:id,reason:"guard_active"}});
  if(leases.isClosing?.(id))throw te(E.TAB_LEASED,`Tab ${id} is closing.`,{details:{tabId:id,reason:"cleanup_in_progress"}});
  const closeBorrow=leases.borrowState?.(id);
  if(closeBorrow&&!closeBorrow.forfeited&&!closeBorrow.movedObserved){throw te(E.TAB_LEASED,`Tab ${id} is borrowed by ${closeBorrow.clientId}.`,{details:{tabId:id,reason:"borrowed",borrower:closeBorrow.clientId}});}
  await M.detach?.(id)?.catch?.(()=>{});
  try{const _n=chrome.tabs.remove(id);await(M.withTimeout?M.withTimeout(_n,5000,"tabs.remove",null):_n);}catch(e){throw te(E.TIMEOUT,`Timeout dong tab ${id}`,{details:{tabId:id},});}
  M.disposeTab?.(id);store.forgetTab(id);leases.onTabRemoved(id);for(const[k,v]of _N)if(v===id)_N.delete(k);return{text:`Closed ${id}`,data:{tabId:id}};
})
}
export function registerTabsLease({ TOOLS, leases, N, o, O, M, store, num, effectFence }) {
TOOLS.set("tabs_lease",(args={})=>leases.runTool(args,{client:N(args),requireTab:o,tabInfo:O,cdp:M,store,num,effectFence}),)
}
