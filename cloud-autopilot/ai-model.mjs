const defaultModel='gpt-6-luna';
export const selectedModel=env=>env.OPENAI_MODEL||defaultModel;
export const isLuna=model=>/^gpt-6-luna(?:-\d{4}-\d{2}-\d{2})?$/.test(model);
export const is4oMini=model=>/^gpt-4o-mini(?:-\d{4}-\d{2}-\d{2})?$/.test(model);
export function responseOptions(model,{legacyTemperature=false}={}){
 if(isLuna(model))return {reasoning:{effort:'none'}};
 if(legacyTemperature&&is4oMini(model))return {temperature:0};
 return {};
}
