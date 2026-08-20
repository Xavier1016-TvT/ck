import { AutoComplete, Form } from 'antd';
import { funcOptionsFor, funcPlaceholder } from '../constants/funcTypes';

/** 所有物料可选。不进编码、不替代子分类，库存总览可搜可筛 */
export function FuncTypeField({ subcategory, extra, style }) {
  return (
    <Form.Item
      name="funcType"
      label="功能"
      extra={extra || '不进编码。IC 可填 LDO，二极管可填 LED'}
      style={style}
    >
      <AutoComplete
        allowClear
        options={funcOptionsFor(subcategory)}
        placeholder={funcPlaceholder(subcategory)}
      />
    </Form.Item>
  );
}
