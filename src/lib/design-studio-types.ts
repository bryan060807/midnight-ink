export type DesignRevision={id:string;kind:string;width:number;height:number;url:string;createdAt:string;provenance:Record<string,unknown>};
export type DesignArtwork={id:string;name:string;style:string;category:string;tags:string[];favorite:boolean;version:number;createdAt:string;updatedAt:string;currentRevisionId:string;revisions:DesignRevision[];url:string;width:number;height:number};
export type DesignFlashSheet={id:string;name:string;version:number;document:Record<string,unknown>;createdAt:string;updatedAt:string};
