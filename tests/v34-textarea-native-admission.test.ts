import { expect, it } from 'vitest';
import { nativeFormsName, nativeUiBaseEntry, assertNativeUiBaseModule } from '../src/server/native-ui-base.js';
it('admits the explicitly declared physical Textarea module and rejects an unlisted module', async () => {
 const entry=await nativeUiBaseEntry(process.cwd(),{enabled:true,version:'^0.1.2',resolution:'platform-only'},nativeFormsName);
 const textarea=entry?.components?.find(c=>c.tagName==='uib-forms-textarea');
 expect(textarea).toBeTruthy(); expect(textarea?.identity?.componentId).toBe('@ui-base/forms:uib-forms-textarea');
 expect(()=>assertNativeUiBaseModule('./src/controls/uib-forms-textarea.js',nativeFormsName)).not.toThrow();
 expect(()=>assertNativeUiBaseModule('./src/controls/arbitrary.js',nativeFormsName)).toThrow();
});
