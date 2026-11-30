package com.atguigu.java.ai.langchain4j.identity.wechat;

import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

import java.time.Instant;

@Mapper
public interface WechatAuthMapper {
    @Select("SELECT user_id FROM wechat_identity WHERE app_id = #{appId} AND open_id_hash = #{openIdHash}")
    String findUser(String appId, String openIdHash);

    @Select("SELECT status FROM user_account WHERE id = #{userId} FOR UPDATE")
    String lockAccountStatus(String userId);

    @Insert("""
            INSERT INTO wechat_identity (id, app_id, open_id_hash, user_id, created_at)
            VALUES (#{id}, #{appId}, #{openIdHash}, #{userId}, #{now})
            """)
    void bind(String id, String appId, String openIdHash, String userId, Instant now);

    @Insert("""
            INSERT INTO wechat_session (id, user_id, refresh_hash, created_at, expires_at)
            VALUES (#{id}, #{userId}, #{refreshHash}, #{now}, #{expiresAt})
            """)
    void createSession(String id, String userId, String refreshHash, Instant now, Instant expiresAt);

    @Select("SELECT id, user_id, expires_at FROM wechat_session WHERE refresh_hash = #{refreshHash}")
    Session findByRefresh(String refreshHash);

    @Select("""
            SELECT EXISTS (SELECT 1 FROM wechat_session WHERE id = #{id} AND user_id = #{userId}
                           AND revoked_at IS NULL AND expires_at > #{now})
            """)
    boolean isActiveSession(String id, String userId, Instant now);

    @Update("""
            UPDATE wechat_session SET refresh_hash = #{nextHash}, last_refreshed_at = #{now}
            WHERE id = #{id} AND user_id = #{userId} AND refresh_hash = #{previousHash}
                AND revoked_at IS NULL AND expires_at > #{now}
            """)
    int rotate(String id, String userId, String previousHash, String nextHash, Instant now);

    @Update("UPDATE wechat_session SET revoked_at = #{now} WHERE id = #{id} AND user_id = #{userId} AND revoked_at IS NULL")
    int revoke(String id, String userId, Instant now);

    record Session(String id, String userId, Instant expiresAt) { }
}
