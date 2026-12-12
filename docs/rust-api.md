# เปิด Rust API สำหรับทดลองบ้านจำลอง

รันจากราก repository บน branch `feat/rust-simulator-evidence` ใช้ Rust 1.96 หรือ Docker Engine ที่รัน Linux containers ได้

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
$run = Invoke-RestMethod "$base/reset" -Method Post -ContentType application/json -Body '{"requireRequestIds":true}'
$payload = @{ expectedRunId = $run.runId; requestId = [guid]::NewGuid().ToString(); type = 'window.open' } | ConvertTo-Json
Invoke-RestMethod "$base/events" -Method Post -ContentType application/json -Body $payload
Invoke-RestMethod "$base/state"
Invoke-RestMethod "$base/runs/$($run.runId)"
```

ผลรีเซ็ตคือหน้าต่างปิด แอร์เปิด พัดลมปิด และ `timeMs = 0` หลังเปิดหน้าต่าง สถานะที่อ่านกลับต้องมี `windowOpen = true` ส่วน `timeMs` คือเวลาของเหตุการณ์ล่าสุดในรอบ นาฬิกาในเทสต์ควบคุมได้และส่งเหตุการณ์ที่ 25 ms ประวัติรอบเดิมอ่านได้จนกว่าเซิร์ฟเวอร์จะหยุด

ใช้ `docker compose -f compose.rust.yaml down` เมื่อจบการทดลอง

## การทดลองหลายรอบ

- ให้ Experiments เริ่มด้วย `POST /api/v1/home/reset` และ `{"requireRequestIds":true}` จากนั้นทุกคำขอไปยัง `events` และ `commands` ต้องมี `expectedRunId` จากผล reset และ `requestId` ใหม่ต่อการกดหนึ่งครั้ง ตัวอย่างคำสั่ง `{"expectedRunId":"<runId>","requestId":"h4-1","command":"fan.on"}`
- ส่งข้อมูลเดิมด้วย ID เดิมในรอบปัจจุบันเพื่ออ่านคำตอบเดิมโดยไม่ตัดสินหรือดำเนินการซ้ำ H4 ให้สร้าง ID ใหม่สำหรับข้อเสนอครั้งที่สอง ใช้ ID ร่วมกันทั้งเหตุการณ์และคำสั่งในรอบเดียวกัน
- ตรวจรหัสก่อนแก้บ้านและบันทึกประวัติภายในล็อกเดียวกัน รอบเก่าหรือ ID เดิมกับข้อมูลต่างกันคืน HTTP 409 ส่งรหัสไม่ครบหรือว่างคืน 400 ผู้เรียก v1 เดิมยังเริ่มรอบด้วย `{}` และละทั้งคู่ได้ แต่คำขอที่ละรหัสป้องกันการข้ามรอบไม่ได้ จึงใช้เฉพาะการทดสอบความเข้ากันได้
- เมื่อ Core อนุญาต ระบบเก็บ `nextState` เดิมเป็น `predictedState` ตัวจำลองทำเฉพาะคำสั่งที่ได้รับและอ่านค่า `observedState` กลับ เก็บ `execution` เป็น `applied` หรือ `predictionMismatch` หากต่างกันให้คงผล allow เดิมพร้อม HTTP 500 เก็บสถานะที่เกิดจริง หยุดรอบ (`halted: true`) และตอบ 409 สำหรับการเขียนใหม่จน reset เมื่อตัดสิน deny หรือ invalid จะบันทึก `skipped`
- ค่า `clocks.acRestMs` ที่ส่งให้ตัวตัดสินเริ่มนับเมื่อแอร์เปลี่ยนจากเปิดเป็นปิดจริงและล้างเมื่อเริ่มรอบใหม่ การทดสอบนี้ตรวจการส่งเวลา ยังไม่มีคำสั่ง `ac.on` ใน API

## การรับงาน

ชุดทดสอบ HTTP ใน Cargo ตรวจรีเซ็ต เวลา ลำดับ ประวัติรอบ และคำขอผิดรูปแบบ ตัวกำกับคำสั่งจะใช้ Rust Core ของเพื่อนผ่าน [สัญญาแผน v1.3](https://github.com/PavaritPramual/safeflow-studio/blob/f32a83abe1e5cb8bf481ca844f92b5fc26f8ed46/docs/core-contract.md) เมื่อสัญญาและไลบรารีพร้อม ให้ทดสอบคำสั่งกับเกณฑ์อ้างอิงที่ทีมทบทวนแล้ว

## การเชื่อม Rust Core

`POST /api/v1/home/commands` รับ `{"command":"ac.off"}` หรือ `{"command":"fan.on"}` ฝั่ง Studio ส่งสถานะล่าสุด เวลา และตัวอ้างอิงรุ่นกฎให้ฟังก์ชันตัดสินแบบ synchronous ที่ส่งเข้าทาง `router_with_core` ใน `apps/api/src/lib.rs` ตัวจำลองใช้ผล allow แล้วบันทึกสถานะหลังคำสั่งภายในลำดับประมวลผลเดียวกับเหตุการณ์หน้าต่าง ผล allow และ deny คืน HTTP 200 ผล invalid คืน HTTP 500 คำขอผิดรูปแบบคืน HTTP 400

เมื่อรันไบนารีปัจจุบัน เส้นทางคำสั่งคืน invalid พร้อมข้อความว่า Core ยังไม่ได้ตั้งค่า ตัวจำลองเก็บเหตุการณ์นี้ในประวัติและคงสถานะบ้าน ชุดทดสอบใช้ผลตัดสินที่กำหนดไว้เพื่อตรวจการส่งข้อมูล การอัปเดตสถานะ และประวัติ ฝั่งทีมจะเชื่อมไลบรารีจริงที่จุดเริ่มเซิร์ฟเวอร์และใช้เกณฑ์อิสระเพื่อประเมิน H1–H4

## รันชุด HTTP เดียวกันบนสองเครื่อง

ใช้ PowerShell 7 จากรากของ branch ทดลอง แล้วรันคำสั่งนี้เมื่อ Rust API เปิดแล้ว

```powershell
./scripts/test-home-simulator-http.ps1 -BaseUrl http://127.0.0.1:3001
```

เปลี่ยน `-BaseUrl` ให้ชี้ไปยัง TypeScript ที่เปิดจาก commit `5414cda` เพื่อทดสอบสัญญาบ้านจำลองชุดเดียวกัน สคริปต์ตรวจสถานะจากการอ่านกลับ เวลาของเหตุการณ์ ลำดับ ประวัติรอบเดิม การส่งซ้ำ และ HTTP 400/404/409 แล้วคืน JSON เก็บเป็นหลักฐานได้ ให้ผู้รันบันทึก commit ของบริการ รุ่น Rust หรือ Node.js และรุ่น Docker คู่กับไฟล์ผลรัน

หลังทีมบันทึกผลคาดหมายอิสระและเชื่อม Core แล้ว ให้ใช้สคริปต์ H1–H4 ฉบับเดียวกันจากฐาน TypeScript เรียกทั้งสอง API ผ่าน `-BaseUrl` เก็บผลโดยระบุเครื่องที่รันและ commit ของบริการ [สคริปต์ H1–H4 ที่ commit 5414cda](https://github.com/PavaritPramual/safeflow-studio/blob/5414cdad2cd4259f5ddb0178904b8bf9f5436c4d/scripts/test-home-http.ps1)

เมื่อ push ไปที่ `feat/rust-pilot` GitHub Actions จะตรวจ format, Cargo tests และ Clippy จาก lockfile จากนั้นเปิด Docker Compose แล้วรันสคริปต์ตรวจบ้านจำลอง ดู JSON ของรอบได้จาก log ขั้น Verify the simulator over HTTP ผล CI ใช้ยืนยันการรันบนเครื่องใหม่ ส่วนผลจากเครื่องผู้วิจัยทั้งสองคนให้บันทึกตามแผนทดลอง
