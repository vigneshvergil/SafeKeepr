import { useId } from 'react';
import { Platform, Text as NativeText, View } from 'react-native';
import Svg, {
  Circle,
  Defs,
  G,
  LinearGradient,
  Path,
  Rect,
  Stop,
} from 'react-native-svg';

type LogoProps = {
  size?: number;
};

type HorizontalLogoProps = {
  height?: number;
  textColor?: string;
};

const decorativeSvgAccessibilityProps =
  Platform.OS === 'web'
    ? {}
    : {
        accessibilityElementsHidden: true,
        importantForAccessibility: 'no' as const,
      };

export function SafeKeeprShieldLogo({ size = 48 }: LogoProps) {
  const gradientId = `shield-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const backgroundId = `background-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;

  return (
    <Svg
      {...decorativeSvgAccessibilityProps}
      width={size}
      height={size}
      viewBox="0 0 512 512"
      fill="none"
    >
      <Defs>
        <LinearGradient
          id={backgroundId}
          x1="0"
          y1="0"
          x2="512"
          y2="512"
          gradientUnits="userSpaceOnUse"
        >
          <Stop offset="0%" stopColor="#3B82F6" />
          <Stop offset="100%" stopColor="#1D4ED8" />
        </LinearGradient>
        <LinearGradient
          id={gradientId}
          x1="120"
          y1="120"
          x2="392"
          y2="392"
          gradientUnits="userSpaceOnUse"
        >
          <Stop offset="0%" stopColor="#3B82F6" />
          <Stop offset="100%" stopColor="#1D4ED8" />
        </LinearGradient>
      </Defs>
      <Rect
        width="512"
        height="512"
        rx="112"
        fill={`url(#${backgroundId})`}
      />
      <G transform="translate(10, 10)">
        <Path
          d="M246 110 L366 156.4 V252.4 C366 324.4 315.6 388.8 246 410 C176.4 388.8 126 324.4 126 252.4 V156.4 Z"
          fill={`url(#${gradientId})`}
        />
        <Path
          d="M246 136 L340 180 V252.4 C340 311 298.8 363.4 246 380 C193.2 363.4 152 311 152 252.4 V180 Z"
          fill="#0A192F"
        />
        <Circle cx="246" cy="226" r="28" fill="#3B82F6" />
        <Path
          d="M246 254 V316"
          stroke="#3B82F6"
          strokeWidth="24"
          strokeLinecap="round"
        />
      </G>
    </Svg>
  );
}

export function SafeKeeprLogo(props: LogoProps) {
  return <SafeKeeprShieldLogo {...props} />;
}

export function SafeKeeprHorizontalLogo({
  height = 48,
  textColor = '#F4F7FB',
}: HorizontalLogoProps) {
  const gradientId = `shield-icon-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const scale = height / 28;
  const width = height * (240 / 43);

  return (
    <View
      accessible
      accessibilityLabel="SafeKêêpr"
      style={{
        width,
        height,
        flexDirection: 'row',
        alignItems: 'center',
      }}
    >
      <Svg
        {...decorativeSvgAccessibilityProps}
        width={50}
        height={50}
        viewBox="8 8 32 36"
        fill="none"
      >
        <Defs>
          <LinearGradient
            id={gradientId}
            x1="0"
            y1="0"
            x2="40"
            y2="40"
            gradientUnits="userSpaceOnUse"
          >
            <Stop offset="0%" stopColor="#3B82F6" />
            <Stop offset="100%" stopColor="#1D4ED8" />
          </LinearGradient>
        </Defs>
        <G transform="translate(6, 6)">
          <Path
            d="M20 4L32 8.7V18.7C32 26.2 26.9 32.9 20 35.1C13.1 32.9 8 26.2 8 18.7V8.7L20 4Z"
            fill={`url(#${gradientId})`}
          />
          <Path
            d="M20 6.5L29.5 10.2V18.7C29.5 24.6 25.5 29.8 20 31.6C14.5 29.8 10.5 24.6 10.5 18.7V10.2L20 6.5Z"
            fill="#0A192F"
          />
          <Circle cx="20" cy="15" r="3" fill="#3B82F6" />
          <Path
            d="M20 18V24"
            stroke="#3B82F6"
            strokeWidth="2.5"
            strokeLinecap="round"
          />
        </G>
      </Svg>
      <View style={{ marginLeft: 4 * scale }}>
        <NativeText
          numberOfLines={1}
          style={{
            color: textColor,
            fontFamily: 'System',
            fontSize: 22 * scale,
            letterSpacing: 1 * scale,
            fontWeight: '700',
            lineHeight: 22 * scale,
          }}
        >
          Safe<NativeText style={{ color: '#3B82F6' }}>Kêêpr</NativeText>
        </NativeText>
        <NativeText
          numberOfLines={1}
          style={{
            color: '#64748B',
            fontFamily: 'System',
            fontSize: 7 * scale,
            fontWeight: '700',
            letterSpacing: 1.1 * scale,
            lineHeight: 10 * scale,
          }}
        >
          LOCK • BACKUP • RESTORE
        </NativeText>
      </View>
    </View>
  );
}

export function SafeKeeprSplashScreen() {
  const gradientId = `splash-shield-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;

  return (
    <View
      style={{
        flex: 1,
        backgroundColor: '#0A192F',
        justifyContent: 'center',
        alignItems: 'center',
      }}
    >
      <Svg width="300" height="240" viewBox="0 0 300 240" fill="none">
        <Defs>
          <LinearGradient
            id={gradientId}
            x1="0"
            y1="0"
            x2="160"
            y2="160"
            gradientUnits="userSpaceOnUse"
          >
            <Stop offset="0%" stopColor="#3B82F6" />
            <Stop offset="100%" stopColor="#1D4ED8" />
          </LinearGradient>
        </Defs>
        <G transform="translate(70, 40)">
          <Path
            d="M80 16L128 34.8V74.8C128 104.8 107.6 131.6 80 140.4C52.4 131.6 32 104.8 32 74.8V34.8L80 16Z"
            fill={`url(#${gradientId})`}
          />
          <Path
            d="M80 25L118 40V74.8C118 99 101.6 120.6 80 127.8C58.4 120.6 42 99 42 74.8V40L80 25Z"
            fill="#0A192F"
          />
          <Circle cx="80" cy="62" r="10" fill="#3B82F6" />
          <Path
            d="M80 72V94"
            stroke="#3B82F6"
            strokeWidth="9"
            strokeLinecap="round"
          />
        </G>
      </Svg>
      <NativeText
        style={{
          color: '#FFFFFF',
          fontFamily: 'System',
          fontSize: 32,
          fontWeight: '700',
          marginTop: -4,
        }}
      >
        Safe<NativeText style={{ color: '#3B82F6' }}>Kêêpr</NativeText>
      </NativeText>
      <NativeText
        style={{
          color: '#64748B',
          fontFamily: 'System',
          fontSize: 10,
          fontWeight: '700',
          letterSpacing: 4,
          marginTop: 4,
        }}
      >
        YOUR SECURE DIGITAL VAULT
      </NativeText>
    </View>
  );
}

export function ShieldKeyholeGlyph({ size = 28 }: LogoProps) {
  return (
    <Svg
      {...decorativeSvgAccessibilityProps}
      width={size}
      height={size}
      viewBox="0 0 64 64"
    >
      <Path d="M32 6 52 13v15c0 14-8 24-20 30-12-6-20-16-20-30V13L32 6Z" fill="#FFFFFF" />
      <Circle cx="32" cy="26" r="5.2" fill="#1D4ED8" />
      <Path d="M29 30h6l2.8 13h-11.6L29 30Z" fill="#1D4ED8" />
    </Svg>
  );
}

export function GoogleDriveIcon({ size = 24 }: LogoProps) {
  return (
    <Svg
      {...decorativeSvgAccessibilityProps}
      width={size}
      height={size}
      viewBox="0 0 24 24"
    >
      <Path d="M8.28 3h7.44l7.2 12.48h-7.44L8.28 3Z" fill="#00832D" />
      <Path d="M8.28 3 1 15.48l3.72 6.44 7.2-12.48L8.28 3Z" fill="#FFBA00" />
      <Path d="m4.72 21.92 3.72-6.44h14.48l-3.72 6.44H4.72Z" fill="#0066DA" />
    </Svg>
  );
}

export type IconName =
  | 'chevron-left'
  | 'close'
  | 'eye'
  | 'eye-off'
  | 'plus'
  | 'search'
  | 'settings';

type IconProps = {
  color: string;
  name: IconName;
  size?: number;
};

export function Icon({ color, name, size = 20 }: IconProps) {
  return (
    <Svg
      {...decorativeSvgAccessibilityProps}
      width={size}
      height={size}
      viewBox="0 0 24 24"
    >
      {name === 'chevron-left' ? (
        <Path
          d="m15 18-6-6 6-6"
          fill="none"
          stroke={color}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="2"
        />
      ) : name === 'close' ? (
        <Path
          d="m18 6-12 12M6 6l12 12"
          fill="none"
          stroke={color}
          strokeLinecap="round"
          strokeWidth="2"
        />
      ) : name === 'eye' ? (
        <>
          <Path
            d="M2.5 12s3.2-6 9.5-6 9.5 6 9.5 6-3.2 6-9.5 6-9.5-6-9.5-6Z"
            fill="none"
            stroke={color}
            strokeLinejoin="round"
            strokeWidth="1.8"
          />
          <Circle
            cx="12"
            cy="12"
            r="2.5"
            fill="none"
            stroke={color}
            strokeWidth="1.8"
          />
        </>
      ) : name === 'eye-off' ? (
        <>
          <Path
            d="M3 3l18 18M10.6 6.2A10.7 10.7 0 0 1 12 6c6.3 0 9.5 6 9.5 6a15 15 0 0 1-3.1 3.8M6.2 6.2C3.9 7.7 2.5 12 2.5 12s3.2 6 9.5 6c.8 0 1.5-.1 2.2-.3"
            fill="none"
            stroke={color}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="1.8"
          />
        </>
      ) : name === 'plus' ? (
        <Path
          d="M12 5v14M5 12h14"
          fill="none"
          stroke={color}
          strokeLinecap="round"
          strokeWidth="2"
        />
      ) : name === 'search' ? (
        <>
          <Circle
            cx="10.8"
            cy="10.8"
            r="6.8"
            fill="none"
            stroke={color}
            strokeWidth="1.8"
          />
          <Path
            d="m16 16 4.5 4.5"
            fill="none"
            stroke={color}
            strokeLinecap="round"
            strokeWidth="1.8"
          />
        </>
      ) : name === 'settings' ? (
        <>
          <Path
            d="M10.4 2.75h3.2l.55 2.1a7.9 7.9 0 0 1 1.62.68l1.98-1.08 2.27 2.27-1.08 1.98a7.9 7.9 0 0 1 .68 1.62l2.1.55v3.2l-2.1.55a7.9 7.9 0 0 1-.68 1.62l1.08 1.98-2.27 2.27-1.98-1.08a7.9 7.9 0 0 1-1.62.68l-.55 2.1h-3.2l-.55-2.1a7.9 7.9 0 0 1-1.62-.68l-1.98 1.08-2.27-2.27 1.08-1.98a7.9 7.9 0 0 1-.68-1.62l-2.1-.55v-3.2l2.1-.55a7.9 7.9 0 0 1 .68-1.62L3.28 6.72l2.27-2.27 1.98 1.08a7.9 7.9 0 0 1 1.62-.68l1.25-2.1Z"
            fill="none"
            stroke={color}
            strokeLinejoin="round"
            strokeWidth="1.7"
          />
          <Circle
            cx="12"
            cy="12"
            r="3.1"
            fill="none"
            stroke={color}
            strokeWidth="1.7"
          />
        </>
      ) : null}
    </Svg>
  );
}
