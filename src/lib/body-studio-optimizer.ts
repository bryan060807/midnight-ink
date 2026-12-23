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

/** Design Studio-only prompt guidance. The artist's brief and selected output
 * format take precedence over preset recommendations. No provider calls here. */
export type DesignStudioPromptInput = {
  action: string;
  description: string;
  refinement: string;
  style: string;
  complexity: string;
  format: string;
  size: string;
  background: 'opaque' | 'transparent' | 'auto';
  hasReference: boolean;
  negative: string;
};

const designStyleGuidance: Record<string, string> = {
  Blackwork: 'Graphic black ink masses, deliberate negative space and a strong, readable silhouette.',
  Gothic: 'Dark gothic atmosphere, elegant pointed forms and dramatic contrast; retain the requested subject and period details.',
  'Dark illustrative': 'Dark editorial illustration with expressive, intentional contours, textured rendering and moody composition.',
  'American traditional': 'Bold, consistent black outlines, iconic simplified shapes and clear graphic separation; classic tattoo flash construction.',
  'Neo-traditional': 'Confident variable-weight contours, ornate readable forms and a deliberate hierarchy of details.',
  'Fine line': 'Delicate, precise thin marks and generous open space; avoid heavy outlines or dense decoration unless requested.',
  Geometric: 'Precise geometric relationships, symmetry where requested, clean intersections and consistent spacing.',
  Japanese: 'Flowing composition, confident contours and balanced positive and negative space; use only the motifs the artist requests.',
  Tribal: 'Strong, rhythmic graphic forms and clear negative space; preserve requested motifs without inventing culturally specific symbolism.',
  Lettering: 'Maintain the exact supplied text, spelling, case, order and punctuation; prioritize legibility and intentional spacing.',
  Minimalist: 'Essential shapes, restrained marks and generous open space; omit unnecessary ornamentation.',
  Custom: 'Follow the artist’s described rendering style rather than imposing a preset.',
};

function designRendering(style: string, format: string): string[] {
  const lineOnly = format === 'Clean linework' || format === 'Stencil-oriented';
  const realistic = style === 'Realism';
  const lineStyleGuidance = style === 'Blackwork'
    ? 'Translate the graphic silhouette and planned negative-space shapes into clear enclosing contours, rather than solid black fills.'
    : style === 'Dark illustrative'
      ? 'Translate the dark illustrative subject into readable intentional contours and essential interior detail, not tonal texture.'
      : undefined;
  const styleInstruction = realistic
    ? lineOnly
      ? 'Use accurate natural proportions, anatomy, perspective and observed contours translated into the requested line-only format.'
      : 'Render with photographic fidelity: lifelike proportions, dimensional volume, coherent directional lighting, authentic surface textures, subtle highlights and shadows, and organic edge transitions. Model forms through light and value instead of drawn borders; avoid cartoon, vector, comic, cel-shaded or outlined flash rendering unless the artist explicitly requests it.'
    : (lineOnly ? lineStyleGuidance : undefined) ?? designStyleGuidance[style] ?? 'Follow the artist’s described style.';
  const formatInstruction = format === 'Clean linework'
    ? 'Clean linework only: deliberate contours and necessary interior structure, with no tonal shading or color fills unless explicitly requested.'
    : format === 'Stencil-oriented'
      ? 'Transfer-oriented line art: clear, continuous black contours and essential interior guides on a clean field; no tonal gradients or color fills unless explicitly requested.'
      : format === 'Black and gray'
        ? realistic
          ? 'Use a continuous monochrome value range with soft tonal transitions, deep shadows, natural highlights and no imposed black outlines.'
          : 'Render in black and grayscale values only, using shading appropriate to the chosen style and intentional open negative space.'
        : format === 'Full color'
          ? realistic
            ? 'Use lifelike, subject-appropriate colors, nuanced hue and value transitions, natural highlights and reflected light. Preserve specified colors and their placement; let light, texture and local contrast define edges rather than hard color boundaries.'
            : 'Use the artist’s requested palette and color placement; match the chosen style’s rendering, with legible contrast and intentional negative space.'
          : 'Follow the requested artwork format.';
  return [styleInstruction, formatInstruction];
}

function designComplexity(style: string, format: string, complexity: string): string {
  const lineOnly = format === 'Clean linework' || format === 'Stencil-oriented';
  const neutral: Record<string, string> = {
    Beginner: 'Use a simplified, coherent composition, larger readable forms and fewer minor details.',
    Intermediate: 'Use moderate detail, a readable composition and clearly separated major forms.',
    Advanced: 'Use sophisticated composition and intricate but readable detail; maintain a coherent visual hierarchy.',
    Unrestricted: 'Follow the requested artistic detail without imposing simplification.',
  };
  const detail = neutral[complexity] ?? '';
  if (style === 'Realism' && !lineOnly && complexity !== 'Unrestricted') {
    return [detail, 'When simplifying detail, use composition and scale rather than replacing natural tonal modeling with bold linework or flat fills.'].filter(Boolean).join(' ');
  }
  return detail;
}

export function buildDesignStudioPrompt(input: DesignStudioPromptInput): string {
  const {action, description, refinement, style, complexity, format, size, background, hasReference, negative} = input;
  const editing = action !== 'generate';
  const brief = action === 'edit' ? refinement : action === 'regenerate'
    ? (description.trim() || 'Recreate the selected saved design faithfully as a new variation.')
    : description;
  const styleConversion = action === 'edit' && Boolean(style.trim()) && refinement.trim() === `Convert to ${style}`;
  const grayConversion = action === 'edit' && refinement.trim() === 'Convert to black and gray';
  const lineConversion = action === 'edit' && refinement.trim() === 'Convert to clean linework';
  const treatment = !editing
    ? [`Tattoo style: ${style}. Artwork format: ${format}. Intended tattoo size: ${size}.`, ...designRendering(style, format), designComplexity(style, format, complexity)]
    : styleConversion
      ? [`Convert to ${style} while preserving the source subject and composition.`, style === 'Realism'
          ? 'Use lifelike dimensional modeling, natural proportions, realistic textures and coherent lighting; define forms by value rather than heavy outlines, while preserving the source palette unless the artist requests otherwise.'
          : designStyleGuidance[style] ?? 'Follow the requested style.']
      : grayConversion
        ? ['Convert to black and grayscale values only; preserve the source composition and rendering characteristics.']
        : lineConversion
          ? ['Convert to clean deliberate contour and interior linework; preserve the source subject, structure and composition.']
          : [];
  const backgroundInstruction = background === 'transparent'
    ? 'Isolated artwork on a transparent background.'
    : background === 'opaque'
      ? 'Standalone artwork on a clean solid background, white unless the artist requests another color.'
      : 'Choose a background consistent with the artist request.';
  return [
    brief,
    editing
      ? 'Reference 1 is the source artwork. Make only the explicitly requested changes and preserve every other characteristic, including subject, count, anatomy, composition, orientation, lettering, style and palette unless requested otherwise. Any additional reference applies only to explicitly requested properties.'
      : hasReference
        ? 'Use the supplied artwork reference only for the explicitly requested properties; do not substitute a different subject.'
        : '',
    ...treatment,
    backgroundInstruction,
    'Preserve the requested subject, count, anatomy, orientation, relationships and exact requested lettering. Do not add unrelated objects, signatures, watermarks, skin or mockups. The artist’s explicit request takes precedence over generic stylistic and complexity guidance.',
    negative ? 'Avoid: ' + negative : '',
  ].filter(Boolean).join('\n');
}

/** Only the exact FLUX Klein deployment receives image-first prompt treatment.
 * The generic provider's existing style-aware prompt remains unchanged. */
export function usesFluxKleinPrompt(provider?: string): boolean {
  return provider === 'cloudflare/@cf/black-forest-labs/flux-2-klein-4b';
}

const fluxStyle: Record<string, {rendered: string; line: string}> = {
  Blackwork: {rendered:'Bold graphic black shapes, strong silhouette and open negative space.',line:'Graphic silhouette contours and clearly enclosed shapes for blackwork.'},
  Gothic: {rendered:'Dark gothic atmosphere, dramatic contrast, elegant forms and organic detail.',line:'Gothic contour drawing, elegant pointed forms and precise interior detail.'},
  'Dark illustrative': {rendered:'Moody dark editorial illustration, expressive contours and atmospheric textures.',line:'Dark illustrative contour drawing, expressive lines and clear interior shapes.'},
  'American traditional': {rendered:'Classic American traditional flash, bold black outlines and iconic simplified shapes.',line:'American traditional flash outline, bold confident contours and iconic simplified shapes.'},
  'Neo-traditional': {rendered:'Ornate neo-traditional illustration, confident contours, dimensional details and a clear focal hierarchy.',line:'Neo-traditional contour drawing, flowing variable-weight lines and readable ornamental detail.'},
  'Fine line': {rendered:'Delicate precise fine lines, graceful detail and generous open space.',line:'Delicate precise fine-line contours and ample open space.'},
  Geometric: {rendered:'Precise geometric composition, clean intersections and balanced spacing.',line:'Accurate geometric contours, consistent lines and precise intersections.'},
  Japanese: {rendered:'Flowing Japanese-style composition, expressive contours and balanced positive and negative space.',line:'Japanese-style contour artwork with flowing lines, rhythmic forms and balanced space.'},
  Tribal: {rendered:'Strong rhythmic graphic shapes and deliberate open negative space.',line:'Bold rhythmic tribal contour shapes and purposeful negative-space boundaries.'},
  Lettering: {rendered:'Expressive legible lettering, exact requested text and carefully spaced letterforms.',line:'Clean lettering contours, exact requested text and legible letterforms.'},
  Minimalist: {rendered:'Minimalist composition, essential shapes and restrained visual detail.',line:'Minimalist contours, essential shapes and generous open space.'},
  Custom: {rendered:'',line:''},
};

function fluxRendering(style: string, format: string): string[] {
  const lineOnly = format === 'Clean linework' || format === 'Stencil-oriented';
  const realism = style === 'Realism';
  const render = realism
    ? lineOnly
      ? 'Observational contour drawing with accurate natural anatomy and proportions.'
      : format === 'Black and gray'
        ? 'Photorealistic black-and-white studio photography, authentic surface textures, natural proportions and dimensional light and shadow.'
        : 'Photorealistic studio photography, authentic surface textures, natural proportions, subtle imperfections and dimensional light and shadow.'
    : fluxStyle[style]?.[lineOnly ? 'line' : 'rendered'] ?? '';
  const formatCue = format === 'Clean linework'
    ? 'Precise contours, essential interior lines and unfilled shapes.'
    : format === 'Stencil-oriented'
      ? 'Crisp black transfer-ready contours, separated shapes and essential interior guides.'
      : format === 'Black and gray'
        ? realism ? 'Continuous grayscale values and soft tonal transitions.' : 'Black and grayscale palette, tonal depth and intentional contrast.'
        : format === 'Full color'
          ? realism ? 'Lifelike colors, organic hue transitions and natural highlights.' : 'Requested color palette, deliberate color placement and cohesive contrast.'
          : '';
  return [render, formatCue].filter(Boolean);
}

/** Image-first language. Never removes explicit artist wording or user exclusions,
 * never invents subject details, and keeps source-preserving edits distinct. */
export function buildDesignStudioFluxPrompt(input: DesignStudioPromptInput): string {
  const {action,description,refinement,style,complexity,format,background,hasReference,negative} = input;
  const editing = action !== 'generate';
  const brief = action === 'edit' ? refinement : action === 'regenerate'
    ? (description.trim() || 'Recreate the selected saved design faithfully as a new variation.')
    : description;
  const lineOnly = format === 'Clean linework' || format === 'Stencil-oriented';
  const detailCue: Record<string,string> = {
    Beginner:'Simple composition, large distinct forms and restrained detail.',
    Intermediate:'Balanced composition with a clear visual hierarchy.',
    Advanced:'Intricate readable detail and sophisticated composition.',
    Unrestricted:'',
  };
  const explicitStyleConversion = action === 'edit' && Boolean(style.trim()) && refinement.trim() === `Convert to ${style}`;
  const explicitGrayConversion = action === 'edit' && refinement.trim() === 'Convert to black and gray';
  const explicitLineConversion = action === 'edit' && refinement.trim() === 'Convert to clean linework';
  const cues = !editing
    ? [...fluxRendering(style,format), detailCue[complexity] ?? '']
    : explicitStyleConversion
      ? [style === 'Realism'
          ? 'Photorealistic studio photography, authentic textures, natural proportions and dimensional light and shadow.'
          : fluxStyle[style]?.rendered ?? '']
      : explicitGrayConversion
        ? ['Black and grayscale tonal rendering.']
        : explicitLineConversion
          ? ['Precise contours and essential interior lines.']
          : [];
  const reference = editing
    ? 'Reference 1 is the source. Apply only the requested changes; preserve all unrequested details, composition, proportions, text and palette. Additional references apply only to requested properties.'
    : hasReference
      ? 'Use the supplied reference for explicitly requested visual properties and preserve the described subject.'
      : '';
  const backdrop = background === 'transparent'
    ? 'Isolated subject on transparent background.'
    : background === 'opaque'
      ? lineOnly && !editing
        ? 'Standalone linework on a clean solid backdrop, white by default.'
        : 'Isolated standalone subject on a clean solid backdrop, white by default.'
      : '';
  return [brief,reference,...cues,backdrop,negative ? 'Exclude: '+negative : ''].filter(Boolean).join('\n');
}

/** Select the prompt for the displayed, exact provider. Unknown providers retain
 * the previous generic format; the approved text is never rewritten server-side. */
export function buildDesignStudioRequestPrompt(input: DesignStudioPromptInput, provider?: string): string {
  return usesFluxKleinPrompt(provider) ? buildDesignStudioFluxPrompt(input) : buildDesignStudioPrompt(input);
}

export function makeDesignStudioPromptReview(input: DesignStudioPromptInput, provider: string | undefined, referenceIds: string[]): Optimization {
  const review = optimizePrompt({original:buildDesignStudioRequestPrompt(input,provider),referenceIds});
  review.spec.preserve = input.action==='generate'
    ? ['Requested subject, composition and reference identity']
    : ['Source artwork and all unrequested properties'];
  review.spec.output.bodyPreview = false;
  review.spec.output.transparentArtwork = input.background==='transparent';
  review.optimized = usesFluxKleinPrompt(provider)
    ? review.original
    : ['Artist request and design brief:',review.original,'Reference handling: '+(input.action==='generate'?'Follow the artist’s stated reference instructions.':'Reference 1 is the source; preserve all details not explicitly requested to change.'),'Return only the requested finished tattoo artwork.'].join('\n');
  return review;
}
