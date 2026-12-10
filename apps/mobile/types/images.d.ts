// Metro は画像の import を asset id (数値) にする
declare module "*.png" {
  const source: number;
  export default source;
}
