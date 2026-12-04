# Independent check: decode the QR image (rendered by qr.mjs) with OpenCV and parse the ZATCA TLV.
import cv2, base64
img = cv2.copyMakeBorder(cv2.imread('/tmp/shots/qr-only.png'), 40, 40, 40, 40, cv2.BORDER_CONSTANT, value=(255, 255, 255))
txt, _, _ = cv2.QRCodeDetector().detectAndDecode(img)
b = base64.b64decode(txt); i = 0
while i < len(b):
    print(b[i], b[i + 1], b[i + 2:i + 2 + b[i + 1]].decode()); i += 2 + b[i + 1]
