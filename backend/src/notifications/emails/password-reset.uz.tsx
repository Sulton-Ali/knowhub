import {
  Body,
  Button,
  Container,
  Head,
  Heading,
  Html,
  Preview,
  Text,
} from '@react-email/components';
import type { ReactElement } from 'react';

import type { PasswordResetEmailProps } from './password-reset.en';

export const passwordResetSubjectUz = 'KnowHub parolini tiklash';

export default function PasswordResetEmailUz({ resetUrl }: PasswordResetEmailProps): ReactElement {
  return (
    <Html lang="uz">
      <Head />
      <Preview>KnowHub parolini tiklash</Preview>
      <Body style={body}>
        <Container style={container}>
          <Heading style={heading}>Parolni tiklash</Heading>
          <Text style={text}>
            Parolni tiklash so&apos;rovi qabul qilindi. Yangi parol o&apos;rnatish uchun quyidagi
            tugmani bosing. Havola tez orada amal qilmay qoladi.
          </Text>
          <Button href={resetUrl} style={button}>
            Parolni tiklash
          </Button>
          <Text style={footer}>
            Agar bu so&apos;rovni yubormagan bo&apos;lsangiz, xabarni e&apos;tiborsiz qoldiring.
          </Text>
        </Container>
      </Body>
    </Html>
  );
}

const body = { backgroundColor: '#f6f9fc', fontFamily: 'sans-serif' };
const container = { margin: '0 auto', padding: '24px', maxWidth: '480px' };
const heading = { fontSize: '20px', fontWeight: '600', color: '#1a1a1a' };
const text = { fontSize: '14px', lineHeight: '22px', color: '#444' };
const button = {
  backgroundColor: '#2563eb',
  borderRadius: '6px',
  color: '#fff',
  fontSize: '14px',
  fontWeight: '600',
  padding: '12px 20px',
  textDecoration: 'none',
};
const footer = { fontSize: '12px', color: '#888', marginTop: '24px' };
