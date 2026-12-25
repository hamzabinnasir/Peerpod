import React, { useMemo } from 'react';
import { View } from 'react-native';
import QRCode from 'qrcode';

export function QrCode({ value, size = 160 }: { value: string; size?: number }) {
  const matrix = useMemo(() => {
    const qr = QRCode.create(value, { errorCorrectionLevel: 'M' });
    const count = qr.modules.size;
    const rows: boolean[][] = [];
    for (let r = 0; r < count; r++) {
      const row: boolean[] = [];
      for (let c = 0; c < count; c++) {
        row.push(Boolean(qr.modules.get(r, c)));
      }
      rows.push(row);
    }
    return rows;
  }, [value]);

  const n = matrix.length;
  const cell = Math.floor(size / (n + 2));
  const actual = cell * (n + 2);

  return (
    <View
      accessibilityLabel={`QR code for ${value}`}
      style={{
        width: actual,
        height: actual,
        padding: cell,
        backgroundColor: '#fff',
        borderRadius: 12,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {matrix.map((row, r) => (
        <View key={r} style={{ flexDirection: 'row' }}>
          {row.map((dark, c) => (
            <View
              key={c}
              style={{
                width: cell,
                height: cell,
                backgroundColor: dark ? '#0E1A45' : '#fff',
              }}
            />
          ))}
        </View>
      ))}
    </View>
  );
}
