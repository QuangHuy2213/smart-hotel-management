/** Sample catalogue. Never inserted automatically; staff must explicitly confirm. */
export const DEMO_PRODUCTS = [
  {name:'Nước suối',unit:'chai',category:'Đồ uống',price:10000,costPrice:5000,stock:40,minimumStock:5},
  {name:'Nước ngọt Coca-Cola',unit:'lon',category:'Đồ uống',price:20000,costPrice:12000,stock:30,minimumStock:5},
  {name:'Nước cam',unit:'chai',category:'Đồ uống',price:25000,costPrice:15000,stock:24,minimumStock:5},
  {name:'Mì ly',unit:'ly',category:'Đồ ăn',price:25000,costPrice:14000,stock:25,minimumStock:5},
  {name:'Snack khoai tây',unit:'gói',category:'Đồ ăn',price:18000,costPrice:10000,stock:25,minimumStock:5},
  {name:'Cà phê sữa',unit:'ly',category:'Đồ uống',price:35000,costPrice:15000,stock:30,minimumStock:5},
  {name:'Trà chanh',unit:'ly',category:'Đồ uống',price:25000,costPrice:10000,stock:30,minimumStock:5},
  {name:'Bánh quy',unit:'gói',category:'Đồ ăn',price:20000,costPrice:12000,stock:20,minimumStock:5},
  {name:'Bộ bàn chải và kem đánh răng',unit:'bộ',category:'Đồ dùng',price:20000,costPrice:10000,stock:20,minimumStock:5},
  {name:'Khăn tắm bổ sung',unit:'cái',category:'Đồ dùng',price:30000,costPrice:15000,stock:15,minimumStock:3},
] as const;

export function productNameKey(name: string) {
  return name.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLocaleLowerCase('vi-VN')
    .replace(/đ/g,'d').trim().replace(/\s+/g,' ');
}
