export function prepareProviderSmoke():{
  schemaVersion:number;
  operation:string;
  provider:string;
  endpoint:string;
  request:{model:string;prompt:string;n:number;size:string;quality:string;complexity:string;background:string;output_format:string};
  promptBytes:number;
  referenceCount:number;
  requestSha256:string;
  maximumApprovedUsd:number;
  pricing:{currency:string;imageOutputTokensEstimate:number;imageOutputUsdEstimate:number;textInputUsdPerMillionTokens:number;imageInputUsdPerMillionTokens:number;imageOutputUsdPerMillionTokens:number;verifiedMaximumUsd:null;maximumVerified:boolean;transparentSurcharge:string;providerEnforcedDollarCap:boolean};
  outputLimits:{transportBytes:number;imageBytes:number;expectedWidth:number;expectedHeight:number;alphaRequired:boolean;timeoutMs:number};
  execution:{status:string;reason:string;networkRequestsSent:number;automaticRetries:boolean};
  evidenceSources:string[];
};
export function writeProviderSmokePlan(path:string):{prepared:boolean;execution:string;networkRequestsSent:number};
