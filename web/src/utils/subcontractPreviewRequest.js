// Selection changes invalidate in-flight responses immediately, including the debounce interval.
export function createPreviewRequest(){
 let generation=0;
 return {
  invalidate(){generation++;},
  async run(task,{apply,error,settled}){
   const current=++generation;
   try{const result=await task();if(current===generation)apply(result);}
   catch(e){if(current===generation)error(e);}
   finally{if(current===generation)settled();}
  },
 };
}
