import { z } from 'zod';
const unit=z.number().finite().min(0).max(1);
export const bodyLayerSchema=z.object({id:z.string().uuid(),assetId:z.string().uuid(),name:z.string().max(120),x:unit,y:unit,width:unit.positive(),height:unit.positive(),rotation:z.number().finite().min(-360).max(360),opacity:unit,visible:z.boolean(),skewX:z.number().finite().min(-45).max(45),skewY:z.number().finite().min(-45).max(45),mask:z.object({x:unit,y:unit,width:unit.positive(),height:unit.positive()}).strict().optional()}).strict();
export type BodyLayer=z.infer<typeof bodyLayerSchema>;
export const bodyDocumentSchema=z.object({version:z.literal(1),photoAssetId:z.string().uuid().nullable(),layers:z.array(bodyLayerSchema).max(30),region:z.object({x:unit,y:unit,width:unit.positive(),height:unit.positive()}).strict().nullable(),calibration:z.object({knownMm:z.number().positive().max(3000),pixels:z.number().positive().max(20000)}).strict().nullable()}).strict().superRefine((d,ctx)=>{if(new Set(d.layers.map(l=>l.id)).size!==d.layers.length)ctx.addIssue({code:'custom',message:'Layer identifiers must be unique.'});});
export type BodyDocument=z.infer<typeof bodyDocumentSchema>;
export const emptyBodyDocument=():BodyDocument=>({version:1,photoAssetId:null,layers:[],region:null,calibration:null});
export function assetIds(document:BodyDocument){return [...new Set([document.photoAssetId,...document.layers.map(l=>l.assetId)].filter((id):id is string=>!!id))];}
export function transformPoint(layer:BodyLayer,x:number,y:number){const r=layer.rotation*Math.PI/180;const px=(x-.5)*layer.width,py=(y-.5)*layer.height;const sx=px+Math.tan(layer.skewX*Math.PI/180)*py,sy=py+Math.tan(layer.skewY*Math.PI/180)*px;return {x:layer.x+sx*Math.cos(r)-sy*Math.sin(r),y:layer.y+sx*Math.sin(r)+sy*Math.cos(r)};}
export function printPixels(mm:number,dpi=300){if(!Number.isFinite(mm)||mm<=0||mm>1000||!Number.isInteger(dpi)||dpi<72||dpi>600)throw new Error('Choose a print size up to 1000 mm and 72–600 DPI.');return Math.round(mm/25.4*dpi);}
export type BodyAsset={id:string;kind:'body'|'artwork'|'reference';mimeType:string;width:number;height:number;size:number;url:string};
export type BodyProject={id:string;title:string;version:number;document:BodyDocument;assets:BodyAsset[];createdAt:string;updatedAt:string};
