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

export type PasswordResetEmailProps = {
  resetUrl: string;
};

export const passwordResetSubjectEn = 'Reset your KnowHub password';

export default function PasswordResetEmailEn({ resetUrl }: PasswordResetEmailProps): ReactElement {
  return (
    <Html lang="en">
      <Head />
      <Preview>Reset your KnowHub password</Preview>
      <Body style={body}>
        <Container style={container}>
          <Heading style={heading}>Reset your password</Heading>
          <Text style={text}>
            We received a request to reset your password. Click the button below to choose a new
            one. This link expires soon.
          </Text>
          <Button href={resetUrl} style={button}>
            Reset password
          </Button>
          <Text style={footer}>If you did not request a reset, you can ignore this message.</Text>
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
