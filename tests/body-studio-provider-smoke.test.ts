import { describe,expect,it } from 'vitest';
import { prepareProviderSmoke } from '../scripts/body-studio/prepare-provider-smoke.mjs';

describe('paid image smoke preparation',()=>{
  it('prepares one short synthetic transparent draft and keeps unverified maximum cost blocked',()=>{
    const plan=prepareProviderSmoke();
    expect(plan.request).toMatchObject({model:'gpt-image-2.6-flare',n:1,size:'1024x1024',quality:'low',complexity:'low',background:'transparent',output_format:'png'});
    expect(plan.promptBytes).toBeLessThanOrEqual(1024);expect(plan.referenceCount).toBe(0);
    expect(plan.maximumApprovedUsd).toBe(.1);expect(plan.pricing.verifiedMaximumUsd).toBeNull();expect(plan.pricing.maximumVerified).toBe(false);
    expect(plan.execution).toMatchObject({status:'blocked',networkRequestsSent:0,automaticRetries:false});
    expect(plan.requestSha256).toMatch(/^[0-9a-f]{64}$/);
  });
});
