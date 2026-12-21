import '../global.css';
import React from 'react';
import {Stack} from 'expo-router';
import {AppProviders} from '../App';

export default function Layout() {
  return <AppProviders><Stack screenOptions={{headerShown: false}}/></AppProviders>;
}
