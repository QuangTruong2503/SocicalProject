# Prompt đặt tên ảnh bằng AI cho website

Dán nội dung trong khối dưới vào ô **Nội dung prompt**, hoặc bấm **Khôi phục mặc định** sau khi cập nhật frontend. Prompt riêng đã lưu trong trình duyệt được giữ.

AI trả mô tả và cờ cần kiểm tra theo ID; ứng dụng tự ghép tên file, bỏ dấu, chống trùng và thêm đuôi file. Định dạng đầu ra tuân theo [Structured Outputs của OpenAI](https://developers.openai.com/api/docs/guides/structured-outputs).

```text
Đặt mô tả ngắn (descriptor) chuẩn SEO bằng tiếng Việt cho ảnh sản phẩm máy móc, dụng cụ và thiết bị công nghiệp.

- Chọn chi tiết nổi bật nhìn thấy rõ nhất: toàn cảnh; mặt trước, mặt sau, mặt bên, góc nghiêng, nhìn từ trên; hoặc bộ phận cụ thể (đầu kẹp, tay cầm, công tắc, bảng điều khiển, pin, bộ sạc, dây nguồn, phụ kiện, bao bì, tem thông số, thùng carton, kệ hàng).
- Ưu tiên 2–5 từ ngắn gọn, rõ nghĩa (tối đa 8 từ); không thêm từ chỉ để đủ độ dài.
- Ví dụ: "toàn cảnh sản phẩm", "công tắc trên thân máy", "tem thông số", "hàng thực tế tại kho", "thùng sản phẩm xếp chồng". Chỉ dùng khi khớp ảnh thật.
- Chỉ mô tả "tại kho", "lô hàng", "giao hàng" khi bối cảnh thể hiện rõ; không suy diễn từ ảnh thùng carton. Với collage nhiều góc, có thể dùng "tổng hợp góc chụp".
- Không lặp tên sản phẩm, thương hiệu hoặc model; không thêm thông số, xuất xứ, chất liệu không có căn cứ; không dùng từ quảng cáo (giá rẻ, chính hãng, tốt nhất, hàng mới, nguyên seal).
```
