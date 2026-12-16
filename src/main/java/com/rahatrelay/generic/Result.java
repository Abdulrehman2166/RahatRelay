package com.rahatrelay.generic;

import java.util.Objects;
import java.util.function.Function;

/** Simple success/failure wrapper so service methods return clear outcomes. */
public final class Result<T> {
    private final T value;
    private final String error;
    private final boolean ok;

    private Result(T value, String error, boolean ok) {
        this.value = value;
        this.error = error;
        this.ok = ok;
    }

    public static <T> Result<T> ok(T value) {
        return new Result<>(value, null, true);
    }

    public static <T> Result<T> fail(String error) {
        return new Result<>(null, Objects.requireNonNull(error), false);
    }

    public boolean isOk() { return ok; }
    public T value() { return value; }
    public String error() { return error; }

    public <U> Result<U> map(Function<T, U> mapper) {
        if (!ok) return Result.fail(error);
        return Result.ok(mapper.apply(value));
    }
}
