// Emits ML-KEM-768 keygen + encapsulation outputs from miketout/ml-kem for 10 fixed seeds.
// Seeds: d[j] = (i*31 + j) & 255, z[j] = (i*17 + j + 101) & 255, m[j] = (i*13 + j + 7) & 255.
#include "ml_kem/ml_kem_768.hpp"
#include <array>
#include <cstdio>
static void hex(const char* k, const uint8_t* p, size_t n, bool last) {
  std::printf("\"%s\":\"", k);
  for (size_t i = 0; i < n; i++) std::printf("%02x", p[i]);
  std::printf(last ? "\"" : "\",");
}
int main() {
  std::printf("[");
  for (int i = 0; i < 10; i++) {
    std::array<uint8_t, ml_kem_768::SEED_D_BYTE_LEN> d{};
    std::array<uint8_t, ml_kem_768::SEED_Z_BYTE_LEN> z{};
    std::array<uint8_t, ml_kem_768::SEED_M_BYTE_LEN> m{};
    for (size_t j = 0; j < d.size(); j++) d[j] = (i * 31 + j) & 255;
    for (size_t j = 0; j < z.size(); j++) z[j] = (i * 17 + j + 101) & 255;
    for (size_t j = 0; j < m.size(); j++) m[j] = (i * 13 + j + 7) & 255;
    std::array<uint8_t, ml_kem_768::PKEY_BYTE_LEN> pk{};
    std::array<uint8_t, ml_kem_768::SKEY_BYTE_LEN> sk{};
    std::array<uint8_t, ml_kem_768::CIPHER_TEXT_BYTE_LEN> ct{};
    std::array<uint8_t, ml_kem_768::SHARED_SECRET_BYTE_LEN> ss{};
    std::array<uint8_t, ml_kem_768::SHARED_SECRET_BYTE_LEN> ss2{};
    ml_kem_768::keygen(d, z, pk, sk);
    if (!ml_kem_768::encapsulate(m, pk, ct, ss)) return 1;
    ml_kem_768::decapsulate(sk, ct, ss2);
    if (ss != ss2) return 2;
    std::printf(i ? ",{" : "{");
    std::printf("\"i\":%d,", i);
    hex("d", d.data(), d.size(), false);
    hex("z", z.data(), z.size(), false);
    hex("m", m.data(), m.size(), false);
    hex("ek", pk.data(), pk.size(), false);
    hex("dk", sk.data(), sk.size(), false);
    hex("c", ct.data(), ct.size(), false);
    hex("k", ss.data(), ss.size(), true);
    std::printf("}");
  }
  std::printf("]\n");
  return 0;
}
