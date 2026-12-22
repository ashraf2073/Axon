import { render, screen } from '@testing-library/react-native';
import React from 'react';
import { ShopAvatar, shopInitials, shopTone } from '../src/ui/ShopAvatar';

describe('shop profile picture', () => {
  test('initials come from the first two words, and a lone word gives two letters', () => {
    expect(shopInitials('Mama Njeri Farm')).toBe('MN');
    expect(shopInitials('  quick   mart ')).toBe('QM');
    expect(shopInitials('Duka')).toBe('DU');
    expect(shopInitials('A')).toBe('A');
    expect(shopInitials('Maji & Sons')).toBe('MS');
    expect(shopInitials('')).toBe('?');
    expect(shopInitials(null)).toBe('?');
  });

  test('the same name always gets the same colour', () => {
    expect(shopTone('Mama Njeri Farm')).toBe(shopTone('Mama Njeri Farm'));
  });

  test('with no picture the initials show, and with a picture the picture shows', async () => {
    const { rerender } = await render(<ShopAvatar uri={null} name="Mama Njeri Farm" size={60} />);
    expect(screen.getByText('MN')).toBeTruthy();
    expect(screen.getByLabelText('Mama Njeri Farm has no profile picture yet')).toBeTruthy();
    await rerender(<ShopAvatar uri="https://example.test/shop.jpg" name="Mama Njeri Farm" size={60} />);
    expect(screen.queryByText('MN')).toBeNull();
    expect(screen.getByLabelText('Mama Njeri Farm profile picture')).toBeTruthy();
  });
});
