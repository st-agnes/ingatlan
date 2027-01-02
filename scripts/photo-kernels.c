// Fixed batch-one PaddleOCR FP32 kernels for the browser worker.
// Rebuild with Zig 0.14.1 as documented in docs/PHOTO-OCR.md.
// FP32 operation order and the reduction blocks matter for OCR thresholds.
// Arithmetic adapted from ONNX Runtime 1.23.2 MLAS (MIT).
// Copyright (c) Microsoft Corporation. See dist/vendor/photo-scene-ocr/LICENSE-onnxruntime.txt.
// Single image, NCHW, FP32. Compile with -ffp-contract=off.
typedef float vec __attribute__((vector_size(16), aligned(1)));
#define V(p) (*(vec *)(p))
#define EXPORT(name) __attribute__((export_name(#name)))
#define MIN(a, b) ((a) < (b) ? (a) : (b))

// A[m,inner] B[inner,n] -> C[m,n], padded row strides allowed.
static void multiply(const float *a, const float *b, float *c, int m, int n, int inner, int bs, int cs,
                     const float *initial, int prepacked) {
  int block = 128;
  // Dense projections in this recognizer use a single reduction block.
  if (prepacked) {
    block = inner;
  } else if (cs < inner) {
    for (int nb = 128; nb > 16 && cs <= nb / 2; nb /= 2) {
      block *= 2;
    }
  }
  for (int i = 0; i < m; i += 4) {
    int i1 = MIN(i + 1, m - 1), i2 = MIN(i + 2, m - 1), i3 = MIN(i + 3, m - 1), j = 0;
    for (; j + 8 <= n; j += 8) {
      vec aa = {0}, ab = {0}, ba = {0}, bb = {0}, ca = {0}, cb = {0}, da = {0}, db = {0};
      if (initial) {
        aa = V(initial + i * cs + j);
        ab = V(initial + i * cs + j + 4);
        ba = V(initial + i1 * cs + j);
        bb = V(initial + i1 * cs + j + 4);
        ca = V(initial + i2 * cs + j);
        cb = V(initial + i2 * cs + j + 4);
        da = V(initial + i3 * cs + j);
        db = V(initial + i3 * cs + j + 4);
      }
      for (int t = 0; t < inner; t += block) {
        vec a0 = {0}, a1 = {0}, b0 = {0}, b1 = {0}, c0 = {0}, c1 = {0}, d0 = {0}, d1 = {0};
        for (int l = t; l < MIN(inner, t + block); l++) {
          vec u = V(b + l * bs + j), v = V(b + l * bs + j + 4);
          a0 += a[i * inner + l] * u;
          a1 += a[i * inner + l] * v;
          b0 += a[i1 * inner + l] * u;
          b1 += a[i1 * inner + l] * v;
          c0 += a[i2 * inner + l] * u;
          c1 += a[i2 * inner + l] * v;
          d0 += a[i3 * inner + l] * u;
          d1 += a[i3 * inner + l] * v;
        }
        aa += a0;
        ab += a1;
        ba += b0;
        bb += b1;
        ca += c0;
        cb += c1;
        da += d0;
        db += d1;
      }
      V(c + i * cs + j) = aa;
      V(c + i * cs + j + 4) = ab;
      V(c + i1 * cs + j) = ba;
      V(c + i1 * cs + j + 4) = bb;
      V(c + i2 * cs + j) = ca;
      V(c + i2 * cs + j + 4) = cb;
      V(c + i3 * cs + j) = da;
      V(c + i3 * cs + j + 4) = db;
    }
    for (int row = i; row <= i3; row++) {
      for (int col = j; col < n; col++) {
        float sum = initial ? initial[row * cs + col] : 0;
        for (int t = 0; t < inner; t += block) {
          float acc = 0;
          for (int l = t; l < MIN(inner, t + block); l++) {
            acc += a[row * inner + l] * b[l * bs + col];
          }
          sum += acc;
        }
        c[row * cs + col] = sum;
      }
    }
  }
}
static void product(const float *a, const float *b, float *c, int m, int n, int inner, int bs, int cs) {
  multiply(a, b, c, m, n, inner, bs, cs, 0, 0);
}
EXPORT(residual)
void residual(const float *x, const float *w, const float *bias, const float *residual, float *out, int ci,
              int co, int n) {
  multiply(w, x, out, co, n, ci, n, n, residual, 0);
  for (int c = 0; c < co; c++) {
    for (int j = 0; j < n; j++) {
      out[c * n + j] += bias[c];
    }
  }
}
EXPORT(matmul) void matmul(const float *a, const float *b, float *c, int m, int n, int inner) {
  multiply(a, b, c, m, n, inner, n, n, 0, 1);
}
static inline vec every_second(const float *row) {
  return __builtin_shufflevector(V(row), V(row + 4), 0, 2, 4, 6);
}
static inline float depth_pixel(const float *x, const float *w, int h, int width, int kh, int kw, int top,
                                int left, int tail) {
  float sum = 0, group = 0;
  int k = 0;
  for (int i = 0; i < kh; i++) {
    for (int j = 0; j < kw; j++, k++) {
      int r = top + i, c = left + j;
      float t = (unsigned)r < (unsigned)h && (unsigned)c < (unsigned)width ? x[r * width + c] : 0;
      float prod = t * w[k];
      // The WASM GEMV path groups four terms in the final 1–3 scalar outputs.
      if (!tail || k == 0 || k > ((kh * kw - 1) & ~3)) {
        sum += prod;
      } else {
        if ((k & 3) == 1) {
          group = prod;
        } else {
          group += prod;
        }
        if ((k & 3) == 0) {
          sum += group;
        }
      }
    }
  }
  return sum;
}
static void depth(const float *x, const float *w, float *out, int ci, int h, int width, int kh, int kw,
                  int sh, int sw, int ph, int pw, int oh, int ow) {
  int n = oh * ow;
  for (int c = 0; c < ci; c++, x += h * width, w += kh * kw, out += n) {
    for (int r = 0; r < oh; r++) {
      int top = r * sh - ph, j = 0;
      for (; j < ow && j * sw < pw; j++) {
        out[r * ow + j] = depth_pixel(x, w, h, width, kh, kw, top, j * sw - pw, r * ow + j >= (n & ~3));
      }
      // Full horizontal windows only. Every stride-two SIMD load reads one
      // element after its last selected lane, so include it in the bound.
      if (sw == 1 || sw == 2) {
        for (; j + 8 <= ow && j * sw - pw + 8 * sw + kw - 1 <= width && r * ow + j + 8 <= (n & ~3); j += 8) {
          vec a = {0}, b = {0};
          for (int i = 0; i < kh; i++) {
            if ((unsigned)(top + i) >= (unsigned)h) {
              continue;
            }
            const float *p = x + (top + i) * width + j * sw - pw;
            for (int k = 0; k < kw; k++) {
              float t = w[i * kw + k];
              a += t * (sw == 1 ? V(p + k) : every_second(p + k));
              b += t * (sw == 1 ? V(p + k + 4) : every_second(p + k + 8));
            }
          }
          V(out + r * ow + j) = a;
          V(out + r * ow + j + 4) = b;
        }
      }
      for (; j < ow; j++) {
        out[r * ow + j] = depth_pixel(x, w, h, width, kh, kw, top, j * sw - pw, r * ow + j >= (n & ~3));
      }
    }
  }
}

// Copy a patch row at a time. Avoid per-element quotient / remainder.
static void im2col(const float *x, float *tile, int off, int len, int ci, int h, int width, int kh, int kw,
                   int sh, int sw, int ph, int pw, int ow) {
  int top = off / ow * sh - ph, col = off % ow;
  for (int at = 0; at < len; top += sh, col = 0) {
    int count = MIN(ow - col, len - at);
    int shift = at;
    for (int c = 0; c < ci; c++) {
      for (int i = 0; i < kh; i++) {
        for (int j = 0; j < kw; j++, shift += len) {
          float *dst = tile + shift;
          int r = top + i, v = col * sw + j - pw, k = 0;
          if ((unsigned)r < (unsigned)h) {
            const float *row = x + (c * h + r) * width;
            for (; k < count && v < 0; k++, v += sw) {
              dst[k] = 0;
            }
            if (sw == 1) {
              for (; k + 4 <= count && v + 4 <= width; k += 4, v += 4) {
                V(dst + k) = V(row + v);
              }
            }
            if (sw == 2) {
              for (; k + 4 <= count && v + 8 <= width; k += 4, v += 8) {
                V(dst + k) = every_second(row + v);
              }
            }
            for (; k < count && v < width; k++, v += sw) {
              dst[k] = row[v];
            }
          }
          for (; k < count; k++) {
            dst[k] = 0;
          }
        }
      }
    }
    at += count;
  }
}

static float patch[32768];
// This buffer is below __heap_base, outside the JS-managed arena.
EXPORT(clearPatch) void clearPatch(void) {
  for (int i = 0; i < 32768; i++) {
    patch[i] = 0;
  }
}
EXPORT(conv)
void conv(const float *x, const float *w, const float *bias, float *y, int ci, int h, int width, int co,
          int kh, int kw, int sh, int sw, int ph, int pw, int groups) {
  int oh = (h + 2 * ph - kh) / sh + 1, ow = (width + 2 * pw - kw) / sw + 1;
  int n = oh * ow, inner = ci * kh * kw;
  if (groups == 1 && kh == 1 && kw == 1 && sh == 1 && sw == 1 && !ph && !pw) {
    product(w, x, y, co, n, ci, n, n);
  } else if (groups == ci && co == ci) {
    depth(x, w, y, ci, h, width, kh, kw, sh, sw, ph, pw, oh, ow);
  } else {
    int step = MIN(512, (32768 / inner) & ~7);
    if (!step || groups != 1) {
      __builtin_trap();
    }
    for (int off = 0; off < n; off += step) {
      int len = MIN(step, n - off);
      im2col(x, patch, off, len, ci, h, width, kh, kw, sh, sw, ph, pw, ow);
      product(w, patch, y + off, co, len, inner, len, n);
    }
  }
  if (bias) {
    for (int c = 0; c < co; c++) {
      for (int j = 0; j < n; j++) {
        y[c * n + j] += bias[c];
      }
    }
  }
}

// In-place transforms have exactly one consumer in the compiled plan.
EXPORT(binary) void binary(const float *a, const float *b, float *out, int n, int span, int add) {
  if (span == 1) {
    if (add) {
      for (int i = 0; i < n; i++) {
        out[i] = a[i] + b[i];
      }
    } else {
      for (int i = 0; i < n; i++) {
        out[i] = a[i] * b[i];
      }
    }
    return;
  }
  for (int i = 0; i < n; i += span) {
    float t = b[i / span];
    if (add) {
      for (int j = i; j < i + span; j++) {
        out[j] = a[j] + t;
      }
    } else {
      for (int j = i; j < i + span; j++) {
        out[j] = a[j] * t;
      }
    }
  }
}
EXPORT(activation) void activation(const float *x, float *out, int n, int type, float alpha, float beta) {
  int i = 0;
  const vec zero = {0}, one = {1, 1, 1, 1};
  if (type == 0) {
    for (; i + 4 <= n; i += 4) {
      vec t = V(x + i);
      V(out + i) = __builtin_wasm_max_f32x4(t, zero);
    }
  } else {
    for (; i + 4 <= n; i += 4) {
      vec t = V(x + i), z = t * alpha + beta;
      z = __builtin_wasm_min_f32x4(one, __builtin_wasm_max_f32x4(zero, z));
      V(out + i) = type == 1 ? z : z * t;
    }
  }
  for (; i < n; i++) {
    float t = x[i];
    if (type == 0) {
      out[i] = t > 0 ? t : 0;
    } else {
      float a = t * alpha + beta;
      a = a <= 0 ? 0 : (a >= 1 ? 1 : a);
      out[i] = type == 1 ? a : a * t;
    }
  }
}
// Strict float32. Compile with -ffp-contract=off, without fast-math.
// Sigmoid coefficients and numerical order adapted from Microsoft ONNX Runtime
// v1.23.2, onnxruntime/core/mlas/lib/logistic.cpp. Copyright (c) Microsoft
// Corporation. All rights reserved. MIT. See LICENSE-onnxruntime.txt.
EXPORT(pool) void pool(const float *x, float *out, int channels, int n) {
  for (int c = 0; c < channels; c++, x += n) {
    float a = 0, b = 0, d = 0, e = 0;
    int i = 0;
    for (; i + 4 <= n; i += 4) {
      a += x[i];
      b += x[i + 1];
      d += x[i + 2];
      e += x[i + 3];
    }
    float sum = (a + d) + (b + e);
    for (; i < n; i++) {
      sum += x[i];
    }
    out[c] = sum / (float)n;
  }
}

EXPORT(batchnorm)
void batchnorm(const float *x, const float *scale, const float *bias, const float *mean,
               const float *variance, float *out, int channels, int n) {
  for (int c = 0; c < channels; c++) {
    float inv = 1.0f / __builtin_sqrtf(variance[c] + 1.0e-5f);
    float gain = inv * scale[c], offset = bias[c] - mean[c] * gain;
    for (int i = 0; i < n; i++) {
      out[c * n + i] = x[c * n + i] * gain + offset;
    }
  }
}

EXPORT(sigmoid) void sigmoid(const float *x, float *out, int n) {
  for (int i = 0; i < n; i++) {
    float z = x[i];
    z = z < -18.0f ? -18.0f : z > 18.0f ? 18.0f : z;
    float t = z * z;
    float p = 4.37031012579801e-11f * t + 1.15627324459942e-07f;
    p = p * t + 6.08574864600143e-05f;
    p = p * t + 8.51377133304701e-03f;
    p = p * t + 2.48287947061529e-01f;
    float q = 6.10247389755681e-13f * t + 5.76102136993427e-09f;
    q = q * t + 6.29106785017040e-06f;
    q = q * t + 1.70198817374094e-03f;
    q = q * t + 1.16817656904453e-01f;
    q = q * t + 9.93151921023180e-01f;
    float v = (p * z) / q + 0.5f;
    out[i] = v < 0 ? 0 : v > 1 ? 1 : v;
  }
}

EXPORT(gate) void gate(const float *x, const float *y, float *out, int c, int n) {
  for (int i = 0; i < c; i++) {
    for (int j = 0; j < n; j++) {
      float v = x[i * n + j];
      out[i * n + j] = v + v * y[i];
    }
  }
}
EXPORT(expand) void expand(const float *x, float *y, int c, int h, int w, int factor) {
  for (int i = 0; i < c * h; i++) {
    float *row = y + i * factor * factor * w;
    for (int j = 0; j < w; j++) {
      for (int k = 0; k < factor; k++) {
        row[j * factor + k] = x[i * w + j];
      }
    }
    for (int r = 1; r < factor; r++) {
      for (int j = 0; j < w * factor; j++) {
        row[r * w * factor + j] = row[j];
      }
    }
  }
}
// Kernel and stride are both 2; adjacent patches never overlap.
// Width doubles. Interleave four adjacent source pixels into two rows.
EXPORT(upconv) void upconv(const float *x, const float *weights, float *y, int ci, int h, int w, int co) {
  int n = h * w;
  for (int o = 0; o < co; o++) {
    for (int r = 0; r < h; r++) {
      float *top = y + o * 4 * n + r * 4 * w, *bottom = top + 2 * w;
      int j = 0;
      for (; j + 4 <= w; j += 4) {
        vec a = {0}, b = {0}, c = {0}, d = {0};
        for (int k = 0; k < ci; k++) {
          vec v = V(x + k * n + r * w + j);
          const float *t = weights + (k * co + o) * 4;
          a += t[0] * v;
          b += t[1] * v;
          c += t[2] * v;
          d += t[3] * v;
        }
        V(top + 2 * j) = __builtin_shufflevector(a, b, 0, 4, 1, 5);
        V(top + 2 * j + 4) = __builtin_shufflevector(a, b, 2, 6, 3, 7);
        V(bottom + 2 * j) = __builtin_shufflevector(c, d, 0, 4, 1, 5);
        V(bottom + 2 * j + 4) = __builtin_shufflevector(c, d, 2, 6, 3, 7);
      }
      for (; j < w; j++) {
        vec z = {0};
        for (int k = 0; k < ci; k++) {
          z += x[k * n + r * w + j] * V(weights + (k * co + o) * 4);
        }
        top[2 * j] = z[0];
        top[2 * j + 1] = z[1];
        bottom[2 * j] = z[2];
        bottom[2 * j + 1] = z[3];
      }
    }
  }
}

EXPORT(addExpanded) void addExpanded(float *x, const float *y, int c, int h, int w) {
  for (int i = 0; i < c * h; i++) {
    for (int j = 0; j < w; j++) {
      x[i * w + j] += y[i / 2 * (w / 2) + j / 2];
    }
  }
}

// FP32 polynomial constants and operation order adapted from Microsoft ONNX Runtime
// v1.23.2, onnxruntime/core/mlas/lib/erf.cpp. Copyright (c) Microsoft
// Corporation. All rights reserved. MIT. See LICENSE-onnxruntime.txt.
static float exp_negative(float x) {
  const float r = (1.44269504088896341f * x + 12582912.0f) - 12582912.0f;
  float fx = (r * -6.93145752e-1f + x) + r * -1.42860677e-6f;
  float y = 1.38319808e-3f * fx + 8.37550033e-3f;
  y = y * fx + 4.16689515e-2f;
  y = y * fx + 1.66664466e-1f;
  y = y * fx + 4.99999851e-1f;
  y = y * fx + 1;
  y = y * fx + 1;
  union {
    float f;
    unsigned int u;
  } power = {.u = (unsigned int)(127 + (int)r) << 23};
  return y * power.f;
}
static float erf_abs(float x) {
  if (x <= 0.921875f) {
    const float t = x * x;
    float p = -5.99104969e-4f * t + 4.99339588e-3f;
    p = p * t - 2.67667342e-2f;
    p = p * t + 1.12818025e-1f;
    p = p * t - 3.76124859e-1f;
    p = p * t + 1.28379151e-1f;
    return p * x + x;
  }
  if (x > 3.925f) {
    x = 3.925f;
  }
  float p = 1.72948930e-5f * x - 3.83208680e-4f;
  p = p * x + 3.88393435e-3f;
  p = p * x - 2.42545605e-2f;
  p = p * x + 1.06777847e-1f;
  p = p * x + 6.34846687e-1f;
  p = p * x + 1.28717512e-1f;
  return 1.0f - exp_negative(-(p * x + x));
}
EXPORT(gelu) void gelu(const float *x, float *out, int n) {
  for (int i = 0; i < n; i++) {
    const float t = x[i], z = __builtin_fabsf(t);
    const float a = z * 0.7071067811865475f;
    const float v = erf_abs(a);
    out[i] = t * (1.0f + (t < 0 ? -v : v)) * .5f;
  }
}

// FP32 polynomial constants, range reduction and summation order from
// Microsoft ONNX Runtime v1.23.2, onnxruntime/core/mlas/lib/compute.cpp.
static float softmax_exp(float x) {
  x = x < -88.3762626647949f ? -88.3762626647949f : x;
  const float r = (1.44269504088896341f * x + 12582912.0f) - 12582912.0f;
  float fx = (r * -6.93145752e-1f + x) + r * -1.42860677e-6f;
  float p = 0x1.694000p-10f * fx + 0x1.125edcp-7f;
  p = p * fx + 0x1.555b5ap-5f;
  p = p * fx + 0x1.555450p-3f;
  p = p * fx + 0x1.fffff6p-2f;
  p = p * fx + 1;
  p = p * fx + 1;
  union {
    float f;
    unsigned int u;
  } power = {.u = (unsigned int)(127 + (int)r) << 23};
  return p * power.f;
}
EXPORT(softmax) void softmax(const float *x, float *out, int n, int cols) {
  for (int i = 0; i < n; i += cols) {
    float peak = x[i];
    for (int j = 1; j < cols; j++) {
      peak = peak < x[i + j] ? x[i + j] : peak;
    }
    float a = 0, b = 0, c = 0, d = 0;
    int j = 0;
    for (; j + 4 <= cols; j += 4) {
      a += (out[i + j] = softmax_exp(x[i + j] - peak));
      b += (out[i + j + 1] = softmax_exp(x[i + j + 1] - peak));
      c += (out[i + j + 2] = softmax_exp(x[i + j + 2] - peak));
      d += (out[i + j + 3] = softmax_exp(x[i + j + 3] - peak));
    }
    float sum = (a + c) + (b + d);
    for (; j < cols; j++) {
      sum += (out[i + j] = softmax_exp(x[i + j] - peak));
    }
    float scale = 1.f / sum;
    for (j = 0; j < cols; j++) {
      out[i + j] *= scale;
    }
  }
}
