import {Form} from 'antd';
import {useLocalDraft} from './useLocalDraft';
import {pickFields} from './localState';

export function useFormLocalDraft({form,fields,rows=[],rowFields=[],setRows,restoreRows,...options}) {
  Form.useWatch(all=>all,{form,preserve:true});
  return useLocalDraft({...options,value:{form:pickFields(form.getFieldsValue(true),fields),rows:rows.map(row=>pickFields(row,rowFields))},
    apply:async (saved,canApply)=>{
      let restored;
      if(setRows&&Array.isArray(saved.rows)){
        const clean=saved.rows.map(row=>pickFields(row,rowFields));
        restored=restoreRows ? await restoreRows(clean) : clean.map(row=>({...rows.find(old=>old.materialId===row.materialId&&old.key===row.key),...row}));
      }
      if(!canApply())throw Error('Input changed while restoring');
      form.setFieldsValue(pickFields(saved.form,fields));
      if(restored)setRows(restored);
    }});
}
