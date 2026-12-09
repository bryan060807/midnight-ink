import {describe,it,expect} from 'vitest';
import {defaultShortcuts,normalizeBinding,shortcutConflicts,shortcutForEvent,readShortcuts} from '../src/lib/body-studio-shortcuts';
const key=(value:string,mod=false,shift=false)=>({key:value,ctrlKey:mod,metaKey:false,altKey:false,shiftKey:shift});
describe('Body Studio editable shortcuts',()=>{
 it('matches Windows and macOS modifier conventions',()=>{expect(shortcutForEvent(key('z',true),defaultShortcuts)).toBe('undo');expect(shortcutForEvent({...key('z'),metaKey:true},defaultShortcuts)).toBe('undo');expect(shortcutForEvent(key('Z',true,true),defaultShortcuts)).toBe('redo');});
 it('detects normalized collisions and rejects invalid bindings',()=>{expect(normalizeBinding('Ctrl+z')).toBe('Mod+Z');expect(shortcutConflicts({...defaultShortcuts,pan:'v'})).toContain('pan conflicts with select');expect(normalizeBinding('Mod+Mod+Z')).toBeNull();expect(normalizeBinding('Bogus')).toBeNull();});
 it('keeps plus and shift nudge available',()=>{expect(shortcutForEvent(key('+',false,true),defaultShortcuts)).toBe('zoomIn');expect(shortcutForEvent(key('ArrowLeft',false,true),defaultShortcuts)).toBe('left');expect(shortcutForEvent(key('ArrowLeft',true),defaultShortcuts)).toBeUndefined();});
 it('round trips custom persisted settings and ignores corrupt storage',()=>{const custom={...defaultShortcuts,pan:'P'};expect(readShortcuts(JSON.stringify(custom))).toEqual(custom);expect(readShortcuts('{')).toEqual(defaultShortcuts);expect(readShortcuts(JSON.stringify({...custom,pan:'V'}))).toEqual(defaultShortcuts);});
});