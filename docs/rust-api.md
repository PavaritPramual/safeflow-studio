# เปิด Rust API สำหรับทดลองบ้านจำลอง

รันจากราก repository บน branch `feat/rust-pilot` ใช้ Rust 1.96 หรือ Docker Engine ที่รัน Linux containers ได้

```sh
cargo test --workspace --locked
cargo run --locked -p safeflow-api
```

เมื่อเปิดด้วย Cargo ให้ใช้พอร์ต 3000 หากต้องการเปิดคู่กับ TypeScript ให้ใช้ Docker Compose ด้านล่าง ซึ่งเปิด Rust ที่พอร์ต 3001

```sh
docker compose -f compose.rust.yaml up --build -d
```

ลองเรียก API จาก PowerShell หลังเปิดด้วย Docker

```powershell
$base = 'http://127.0.0.1:3001/api/v1/home'
$run = Invoke-RestMethod "$base/reset" -Method Post -ContentType application/json -Body '{}'
Invoke-RestMethod "$base/events" -Method Post -ContentType application/json -Body '{"type":"window.open"}'
Invoke-RestMethod "$base/state"
Invoke-RestMethod "$base/runs/$($run.runId)"
```

ผลรีเซ็ตคือหน้าต่างปิด แอร์เปิด พัดลมปิด และ `timeMs = 0` หลังเปิดหน้าต่าง สถานะที่อ่านกลับต้องมี `windowOpen = true` ส่วน `timeMs` คือเวลาของเหตุการณ์ล่าสุดในรอบ นาฬิกาในเทสต์ควบคุมได้และส่งเหตุการณ์ที่ 25 ms ประวัติรอบเดิมอ่านได้จนกว่าเซิร์ฟเวอร์จะหยุด

ใช้ `docker compose -f compose.rust.yaml down` เมื่อจบการทดลอง

## การรับงาน

ชุดทดสอบ HTTP ใน Cargo ตรวจรีเซ็ต เวลา ลำดับ ประวัติรอบ และคำขอผิดรูปแบบ ตัวกำกับคำสั่งจะใช้ Rust Core ของเพื่อนผ่าน [สัญญา 0.2.0](https://github.com/PavaritPramual/safeflow-studio/blob/5414cdad2cd4259f5ddb0178904b8bf9f5436c4d/docs/core-contract.md) เมื่อสัญญาและไลบรารีพร้อม ให้ทดสอบคำสั่งกับเกณฑ์อ้างอิงที่ทีมทบทวนแล้ว
