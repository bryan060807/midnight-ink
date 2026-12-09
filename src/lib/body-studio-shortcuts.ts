export const defaultShortcuts = {select:'V',pan:'H',rotate:'R',scale:'S',remove:'Delete',undo:'Mod+Z',redo:'Mod+Shift+Z',save:'Mod+S',duplicate:'Mod+D',fit:'Mod+0',zoomIn:'+',zoomOut:'-',left:'ArrowLeft',right:'ArrowRight',up:'ArrowUp',down:'ArrowDown',cancel:'Escape'};
export type ShortcutAction = keyof typeof defaultShortcuts;
export type ShortcutBindings = Record<ShortcutAction,string>;
const keys = new Set(['Delete','Backspace','Escape','ArrowLeft','ArrowRight','ArrowUp','ArrowDown','+','-','0','1','2','3','4','5','6','7','8','9',...'ABCDEFGHIJKLMNOPQRSTUVWXYZ']);
export function normalizeBinding(value:string):string|null {
 const tokens=value.trim().replace(/Control|Command|Meta|Ctrl|Cmd/gi,'Mod').split('+');
 if(value.trim()==='+')return '+';
 const key=tokens.pop() ?? ''; const normalized=key.length===1?key.toUpperCase():key;
 if(!keys.has(normalized)||tokens.some(token=>!['Mod','Shift','Alt'].includes(token))||new Set(tokens).size!==tokens.length)return null;
 return [...['Mod','Alt','Shift'].filter(token=>tokens.includes(token)),normalized].join('+');
}
export function shortcutConflicts(bindings:ShortcutBindings):string[] {const seen=new Map<string,string>();const errors:string[]=[];for(const [action,value]of Object.entries(bindings)){const normalized=normalizeBinding(value);if(!normalized){errors.push(action+': invalid binding');continue;}if(seen.has(normalized))errors.push(action+' conflicts with '+seen.get(normalized));seen.set(normalized,action);}return errors;}
export function shortcutForEvent(event:Pick<KeyboardEvent,'key'|'ctrlKey'|'metaKey'|'shiftKey'|'altKey'>,bindings:ShortcutBindings):ShortcutAction|undefined {
 const key=event.key.length===1?event.key.toUpperCase():event.key;
 const signature=[...(event.ctrlKey||event.metaKey?['Mod']:[]),...(event.altKey?['Alt']:[]),...(event.shiftKey&&key!=='+'?['Shift']:[]),key].join('+');
 // Shift changes nudge distance without requiring a second binding.
 return (Object.keys(bindings)as ShortcutAction[]).find(action=>normalizeBinding(bindings[action])===signature || (['left','right','up','down'].includes(action)&&event.shiftKey&&normalizeBinding(bindings[action])===signature.replace('Shift+','')));
}
export function isTypingTarget(target:EventTarget|null){return target instanceof Element&&!!target.closest('input,textarea,select,[contenteditable=""],[contenteditable="true"],[role="textbox"]');}
export function readShortcuts(raw:string|null):ShortcutBindings {try{const value=JSON.parse(raw??'null');if(!value||typeof value!=='object')return {...defaultShortcuts};const result={...defaultShortcuts,...Object.fromEntries(Object.keys(defaultShortcuts).filter(key=>typeof value[key]==='string').map(key=>[key,value[key]]))};return shortcutConflicts(result).length?{...defaultShortcuts}:result;}catch{return {...defaultShortcuts};}}
