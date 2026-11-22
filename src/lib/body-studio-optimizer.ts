import { z } from 'zod';
import type { BodyDocument } from './body-studio';
export const designSpecificationSchema=z.object({version:z.literal(1),original:z.string().min(1).max(8000),referenceIds:z.array(z.string().uuid()).max(20),constraints:z.array(z.string().max(1000)).max(50),intent:z.enum(['artwork','placement','color','preview','export','mixed']),extracted:z.object({dimensions:z.array(z.string()),colors:z.array(z.string()),restrictions:z.array(z.string()),styles:z.array(z.string())}).strict(),preserve:z.array(z.string().max(1000)).max(60),output:z.object({transparentArtwork:z.boolean(),bodyPreview:z.boolean(),stencilCandidate:z.boolean()}).strict()}).strict();
export type DesignSpecification=z.infer<typeof designSpecificationSchema>;
export type Optimization={original:string;optimized:string;spec:DesignSpecification;issues:string[];requirements:string[]};
export type OptimizationInput={original:string;referenceIds?:string[];constraints?:string[];previous?:DesignSpecification};
/** Conservative local organizer. Exact wording is authoritative; unsupported intent is never invented. */
export function optimizePrompt(input:OptimizationInput):Optimization {
 const original=z.string().min(1).max(8000).parse(input.original);if(!original.trim())throw new Error('Describe the desired design.');
 const intent=classifyRevision(original);const constraints=input.constraints??[];
 const spec=designSpecificationSchema.parse({version:1,original,referenceIds:input.referenceIds??input.previous?.referenceIds??[],constraints:[...new Set([...(input.previous?.constraints??[]),...constraints])],intent,extracted:{dimensions:original.match(/\b\d+(?:\.\d+)?\s*(?:mm|cm|inches|inch)\b/gi)??[],colors:[...new Set(original.match(/\b(?:red|crimson|purple|violet|blue|black|white|green|yellow|orange|pink|grey|gray)\b/gi)??[])],restrictions:original.split(/(?<=[.!?])\s+|\n/).filter(s=>/don't|do not|never|preserve|avoid|keep|except|only/i.test(s)),styles:[...new Set(original.match(/\b(?:traditional|realism|geometric|watercolor|industrial|distressed|blackwork|fine line|tribal|minimalist)\b/gi)??[])]},preserve:[...new Set(['Original body photograph','All unrelated existing tattoos','Unrequested properties of the current approved artwork',...(input.previous?.preserve??[])])],output:{transparentArtwork:true,bodyPreview:true,stencilCandidate:true}});
 const issues:string[]=[];
 if(/(?:exact|precise|actual).*?(?:size|mm|cm|inch)/i.test(original))issues.push('Exact physical sizing needs a measured calibration reference in the photograph.');
 if(/logo|lettering|original reference/i.test(original)&&!spec.referenceIds.length)issues.push('Supply the original reference before requesting faithful logo or lettering preservation.');
 if(/(?:only|just) black/i.test(original)&&/red|blue|purple|colorful/i.test(original))issues.push('Possible conflict between black-only and color instructions. Resolve before approval.');
 if(/smaller/i.test(original)&&/bigger|larger/i.test(original))issues.push('Possible conflicting size instructions. Specify the intended size.');
 if(/don.?t change anything except/i.test(original))issues.push('Restricted revision: review the named exception and preserve every other property.');
 if(input.previous&&intent==='mixed')issues.push('This revision may affect several properties. Review it against the current artwork before generating.');
 const requirements=[original,...spec.constraints,...spec.preserve];
 const optimized=['Artist request (authoritative):',original,'Preserve:',...spec.preserve.map(p=>'- '+p),'Explicit constraints:',...spec.constraints.map(p=>'- '+p),'References: '+(spec.referenceIds.length?'Use the supplied references only for the properties requested by the artist. Do not invent unseen details.':'No reference supplied; do not invent reference details.'),'Output: separate tattoo artwork with transparency when supported. Do not repaint the body photograph. Keep placement and stencil preparation separate.'].join('\n');
 return {original,optimized,spec,issues,requirements};
}
export function classifyRevision(text:string):DesignSpecification['intent'] {
 const s=text.trim().replace(/[.!]$/,'').toLowerCase();
 if(/^(make it (smaller|larger|bigger)|move it (left|right|up|down|toward the knee)|rotate it (left|right))$/.test(s))return 'placement';
 const kinds:DesignSpecification['intent'][]=[];
 if(/move|resize|rotate|smaller|larger|placement/.test(s))kinds.push('placement');
 if(/recolou?r|change.*(?:blue|red|purple)|palette/.test(s))kinds.push('color');
 if(/photo|preview|lighting/.test(s))kinds.push('preview');
 if(/export|dpi|mirror|print/.test(s))kinds.push('export');
 if(/background|shading|logo|subject|draw|design|letters/.test(s))kinds.push('artwork');
 return kinds.length===1?kinds[0]:kinds.length?'mixed':'artwork';
}
export function applyPlacementRevision(document:BodyDocument,layerId:string,instruction:string):BodyDocument {
 if(classifyRevision(instruction)!=='placement')throw new Error('This request needs explicit artwork review.');
 const s=instruction.trim().replace(/[.!]$/,'').toLowerCase();
 const clamp=(v:number)=>Math.min(1,Math.max(0,v));
 return {...document,layers:document.layers.map(l=>{if(l.id!==layerId)return l;
 if(s==='make it smaller')return {...l,width:Math.max(.001,l.width*.9),height:Math.max(.001,l.height*.9)};
 if(s==='make it larger'||s==='make it bigger')return {...l,width:Math.min(1,l.width*1.1),height:Math.min(1,l.height*1.1)};
 if(s==='move it toward the knee')throw new Error('Knee direction is unknown. Use the placement controls.');
 if(s==='move it left')return {...l,x:clamp(l.x-.025)};if(s==='move it right')return {...l,x:clamp(l.x+.025)};
 if(s==='move it up')return {...l,y:clamp(l.y-.025)};if(s==='move it down')return {...l,y:clamp(l.y+.025)};
 if(s==='rotate it left')return {...l,rotation:Math.max(-360,l.rotation-5)};if(s==='rotate it right')return {...l,rotation:Math.min(360,l.rotation+5)};
 throw new Error('Use the manual controls for this placement request.');})};
}
export type PromptApproval={original:string;optimized:string;spec:DesignSpecification;approved:true;optimizationEnabled:boolean};
export function approveOptimization(review:Optimization,editedPrompt=review.optimized,optimizationEnabled=true):PromptApproval {
 const optimized=z.string().min(1).max(16000).parse(optimizationEnabled?editedPrompt:review.original);
 return {original:review.original,optimized,spec:designSpecificationSchema.parse(review.spec),approved:true,optimizationEnabled};
}
export function approvalMatches(approval:PromptApproval,review:Optimization,editedPrompt:string,enabled:boolean){return approval.original===review.original&&approval.optimized===(enabled?editedPrompt:review.original)&&approval.optimizationEnabled===enabled&&JSON.stringify(approval.spec)===JSON.stringify(review.spec);}

export const promptApprovalSchema=z.object({original:z.string().min(1).max(8000),optimized:z.string().min(1).max(16000),spec:designSpecificationSchema,approved:z.literal(true),optimizationEnabled:z.boolean()}).strict().superRefine((value,ctx)=>{if(value.spec.original!==value.original)ctx.addIssue({code:'custom',message:'The original request must match the specification.'});if(!value.optimizationEnabled&&value.optimized!==value.original)ctx.addIssue({code:'custom',message:'Use Original must preserve the original request.'});});
