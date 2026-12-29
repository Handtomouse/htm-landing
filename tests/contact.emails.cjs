'use strict'

// Shared cases for the real API and the live validation in the built modal.
module.exports = {
  valid: [
    'studio+web@example.invalid', "o'neil@dept.example.com.au", 'a@b.co',
    '  Casey.Lee+print@New-Studio.example  ', 'info@xn--bcher-kva.example',
    'first_last@a.b.example', 'a'.repeat(64) + '@example.invalid',
  ],
  invalid: [
    '', 'address', '@example.invalid', 'a@studio', 'a@studio.c',
    'a b@studio.co', 'a..b@studio.co', '.a@studio.co', 'a.@studio.co',
    'a@studio..co', 'a@-studio.co', 'a@studio-.co', 'a@my_studio.co',
    'a@@studio.co', 'a'.repeat(65) + '@example.invalid',
    'a@' + 'b'.repeat(64) + '.example',
  ],
}
